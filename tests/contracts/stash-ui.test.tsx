// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T051 (WP6): the stash UI through a Workbench mount and a bridge double. T059 makes these cases green.
// Spec FR-001 to FR-006, FR-009 to FR-012, FR-015, FR-021, FR-034. Plan.md D5, D10, M3, M5. Expected texts are plan.md "Texts", word for word.
// The cases find controls by role and accessible name only, so they fix no component props of T055 to T058.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { A, B, C, TOKEN, keyMenu, menu, menuName, menuWorld, option, popover, rightClick } from "./commit-menu-fake";
import { stubLayout } from "./history-fake";
import { answer, button, click, itemLabel, menuItem, mountWorkbench, press, settle, succeeded, text, unmountAll, warmWorkbench, type World } from "./sync-fake";

printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/CommitActions.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/CommitChanges.tsx", import.meta.dir);
printOrigin("../../src/frontend/stash/StashDetails.tsx", import.meta.dir);
printOrigin("../../src/frontend/stash/StashesGroup.tsx", import.meta.dir);
mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
mock.module("../../src/frontend/changes/PatchView", () => ({ default: ({ patch }: { patch: string }) => <pre>{patch}</pre> }));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
await warmWorkbench(workbench);
const { LOCAL_DATE } = await import("../../src/frontend/history/CommitDetails");

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(async () => {
  await unmountAll();
});

// ---- Stash fixtures (data-model §1, §2; contract Δ3 `readStashes`) ----

const W0 = "e0e0e0e0e0e0".padEnd(40, "5");
const I0 = "e1e1e1e1e1e1".padEnd(40, "6");
const U0 = "e2e2e2e2e2e2".padEnd(40, "7");
const W1 = "f0f0f0f0f0f0".padEnd(40, "8");
const I1 = "f1f1f1f1f1f1".padEnd(40, "9");
const W2 = "a0a0a0a0a0a0".padEnd(40, "a");
const VIEWS = { working: fixtureId(0x1501), staged: fixtureId(0x1502), untracked: fixtureId(0x1503) };
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const author = { name: "A", email: "a@example.invalid" };
const entry = (oid: string, position: number, message: string, parents: string[]) => ({ oid, position, selector: `stash@{${position}}`, message, invalidUtf8: false, time: 1_700_000_000 - position * 3600, parents, author });
const STASH_0 = entry(W0, 0, "On main: Try the new parser", [A, I0, U0]);
const STASH_1 = entry(W1, 1, "WIP on main: a1b2c3d4e5f6 Update the guide", [B, I1]);
// U-7: a reflog record with fewer than 2 parents stays listed and is not stash-like.
const STASH_2 = entry(W2, 2, "Crafted entry", [C]);
const ENTRIES = [STASH_0, STASH_1, STASH_2];
const NOT_STASH_LIKE = "This entry is not a stash commit. It has no index commit.";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const PATCH = "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new\n";
// Plan.md D5 targets: `working` W against [H], `staged` I against [H], `untracked` U against the empty tree.
const PARTS: Record<string, { parents: string[]; paths: string[] }> = {
  [`${VIEWS.working}:${W0}`]: { parents: [A], paths: ["src/lexer.ts", "src/parser.ts"] },
  [`${VIEWS.staged}:${I0}`]: { parents: [A], paths: ["src/parser.ts"] },
  [`${VIEWS.untracked}:${U0}`]: { parents: [], paths: ["notes/ideas.md"] },
  [`${VIEWS.working}:${W1}`]: { parents: [B], paths: ["docs/guide.md"] },
  [`${VIEWS.staged}:${I1}`]: { parents: [B], paths: [] },
};

type Row = { oid: string; parents: string[]; labels: { kind: "branch" | "stash"; name: string; invalidUtf8: false }[] };
/** A world with the History rows W0 (label `stash`), A (`main`, the checkout), B, and C, and the stash list `entries`. */
function stashWorld(entries: unknown[] = ENTRIES): World {
  const world = menuWorld();
  const rows: Row[] = [
    { oid: W0, parents: [A], labels: [{ kind: "stash", name: "stash", invalidUtf8: false }] },
    { oid: A, parents: [B], labels: [{ kind: "branch", name: "main", invalidUtf8: false }] },
    { oid: B, parents: [C], labels: [] },
    { oid: C, parents: [], labels: [] },
  ];
  world.oids = rows.map((r) => r.oid);
  const person = { name: "A", email: "a@example.invalid" };
  // Feature 002 contract Δ3 rows, as `sync-fake.tsx` builds them, with the stash label on W0.
  world.answers.readHistoryRows = (args) => {
    const payload = args[1] as { at: Record<string, unknown>; count: number; text: string };
    const at = payload.at;
    const first = "row" in at ? (at.row as number) : "oid" in at ? world.oids.indexOf(at.oid as string) : rows.length - 1;
    const counts = { rowCount: rows.length, lanes: 1, complete: true, bytes: 1024 };
    const found = first < 0 || first >= rows.length ? [] : rows.slice(first, first + payload.count);
    if (found.length === 0) return succeeded({ target: "none", ...counts });
    return succeeded({
      target: "found",
      cut: false,
      ...counts,
      rows: found.map((r, k) => ({
        index: first + k,
        oid: r.oid,
        parents: r.parents,
        cell: { node: 0, color: 0, merge: false, limited: false, segments: [], marks: r.parents.length === 0 ? ["root"] : [] },
        labels: r.labels,
        checkout: r.oid === A,
        ...(payload.text === "none" ? {} : { subject: `Commit ${first + k}`, author: person, date: 1_700_000_000, encoding: null, invalidUtf8: false }),
        ...(payload.text === "details" ? { body: "", bodyCut: false, committer: person, committerDate: 1_700_000_000, children: [] } : {}),
      })),
    });
  };
  world.answers.loadHistory = () => succeeded({ rows: rows.length, complete: true });
  world.answers.readStashes = () => succeeded({ entries, complete: true, views: VIEWS });
  world.answers.readCommitChanges = (args) => {
    const payload = args[1] as { viewId: string; oid: string; parent: number };
    const part = PARTS[`${payload.viewId}:${payload.oid}`];
    if (part === undefined) return { requestId: fixtureId(0x15ff), state: "failed", code: "UNKNOWN_TARGET", result: { reason: "absent" } };
    return succeeded({
      changesId: fixtureId(0x1600 + Object.keys(PARTS).indexOf(`${payload.viewId}:${payload.oid}`)),
      viewId: payload.viewId,
      oid: payload.oid,
      parents: part.parents,
      base: part.parents.length === 0 ? { kind: "empty-tree", oid: EMPTY_TREE } : { kind: "parent", index: 0, oid: part.parents[0] },
      files: part.paths.map((path, fileId) => ({ fileId, status: part.parents.length === 0 ? "added" : "modified", pathBytes: b64(path), kind: "file" })),
      completeness: { state: "complete" },
    });
  };
  world.answers.readCommitFile = (args) => {
    const payload = args[1] as { changesId: string; fileId: number };
    return succeeded({ changesId: payload.changesId, fileId: payload.fileId, patchId: fixtureId(0x1700 + payload.fileId), facts: {}, binary: false, patch: b64(PATCH), completeness: { state: "complete" } });
  };
  return world;
}
type Double = Awaited<ReturnType<typeof mountWorkbench>>;
/** Mounts the Workbench. The constrained profile shows the references first, as `workbench-worktrees.test.tsx` does. */
async function mount(world: World = stashWorld()) {
  const double = await mountWorkbench(workbench, world);
  const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
  if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await click(toggle);
  return double;
}

// ---- Queries by role and accessible name ----

const headingButtons = (name: string) => [...document.querySelectorAll<HTMLElement>("button")].filter((b) => { const label = b.getAttribute("aria-label") ?? ""; return label === name || label.startsWith(`${name}, `); });
/** The Stashes group heading button (pattern `WorktreesGroup.tsx`: the name and the count in `aria-label`). */
function groupHeading(): HTMLElement {
  const found = headingButtons("Stashes");
  if (found.length !== 1) throw new Error(`expected one Stashes group heading, found ${found.length}`);
  return found[0]!;
}
function stashList(): HTMLElement {
  const id = groupHeading().id;
  const list = id === "" ? null : document.querySelector<HTMLElement>(`[role="listbox"][aria-labelledby="${id}"]`);
  if (list === null) throw new Error("the Stashes group has no listbox named by its heading");
  return list;
}
const rows = () => [...stashList().querySelectorAll<HTMLElement>('[role="option"]')];
const rowNames = () => rows().map((r) => r.getAttribute("aria-label") ?? "");
function stashRow(selector: string): HTMLElement {
  const found = rows().filter((r) => (r.getAttribute("aria-label") ?? "").startsWith(`${selector}, `));
  if (found.length !== 1) throw new Error(`expected one row ${selector}, found ${found.length}`);
  return found[0]!;
}
const activeRow = () => document.getElementById(stashList().getAttribute("aria-activedescendant") ?? "")?.getAttribute("aria-label") ?? null;
const selectedRows = () => rows().filter((r) => r.getAttribute("aria-selected") === "true").map((r) => r.getAttribute("aria-label") ?? "");
const describedText = (element: Element) => (element.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id !== "").map((id) => text(document.getElementById(id) ?? document.createElement("i"))).join(" ");
/** The labelled menu groups: label text, then the item labels. */
const labelledGroups = () =>
  [...(menu()?.querySelectorAll('[role="group"]') ?? [])].map((g) => ({ label: text(g.querySelector('[data-slot="dropdown-menu-label"]') ?? document.createElement("i")), items: [...g.querySelectorAll('[role="menuitem"]')].map(itemLabel) }));
const menuGroups = () => [...(menu()?.querySelectorAll('[role="group"]') ?? [])].map((g) => [...g.querySelectorAll('[role="menuitem"]')].map(itemLabel));
/** A check box by its label text: the native input in a label, or a `role="checkbox"` element with `aria-label` or `aria-labelledby`. */
function checkbox(label: string, from: ParentNode = document): HTMLElement {
  const candidates = [...from.querySelectorAll<HTMLElement>('input[type="checkbox"], [role="checkbox"]')];
  const nameOf = (e: HTMLElement) => {
    const by = e.getAttribute("aria-labelledby");
    if (by !== null) return by.split(" ").map((id) => text(document.getElementById(id) ?? document.createElement("i"))).join(" ");
    const own = e.getAttribute("aria-label");
    if (own !== null) return own;
    const wrap = e.closest("label") ?? (e.id === "" ? null : document.querySelector(`label[for="${e.id}"]`));
    return wrap === null ? "" : text(wrap);
  };
  const found = candidates.filter((e) => nameOf(e) === label || nameOf(e).startsWith(`${label} `));
  if (found.length !== 1) throw new Error(`expected one check box "${label}", found ${found.length}: ${candidates.map(nameOf).join(" | ")}`);
  return found[0]!;
}
const checked = (box: HTMLElement) => (box instanceof HTMLInputElement ? box.checked : box.getAttribute("aria-checked") === "true");
const disabled = (box: HTMLElement) => (box instanceof HTMLInputElement ? box.disabled : box.getAttribute("aria-disabled") === "true" || box.hasAttribute("data-disabled"));
const alertDialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const sent = (double: Double, operation: string) => double.calls.filter((c) => c.operation === operation).map((c) => c.args[1] as Record<string, unknown>);
const headings = () => [...document.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, [role="heading"]')].map((h) => text(h));

/** Mounts, then focuses the Stashes list. */
async function focusedList(world?: World) {
  const double = await mount(world);
  await act(async () => stashList().focus());
  return double;
}
/** Answers a pending review of `action` when the UI sent one. */
async function answerReview(double: Double, action: string, plan: Record<string, unknown>) {
  const call = double.pending("reviewWorkbench");
  if (call !== undefined && (call.args[1] as { action?: string }).action === action) await answer(call, succeeded({ action, plan, workbenchToken: TOKEN }));
}

test("with a larger text, the message takes its room first and the date can leave the line", () => {
  const source = readFileSync(join(import.meta.dir, "../../src/frontend/stash/StashesGroup.tsx"), "utf8");
  // happy-dom has no layout. `--larger` is at most 0 at 100%, so both limits are 0 there.
  expect(source).toContain("min-w-[min(40%,var(--larger))] flex-1 flex-wrap content-start gap-x-1 overflow-hidden");
  expect(source).toContain("min-w-0 flex-1 basis-[min(8em,var(--larger))] truncate");
});

describe("Stashes group (spec FR-001, FR-002, FR-034; plan.md D10)", () => {
  test("the group follows the Worktrees group, shows its count, and lists every entry newest first", async () => {
    const double = await mount();
    expect(double.count("readStashes") > 0).toBe(true);
    const heading = groupHeading();
    expect(heading.getAttribute("aria-label")).toBe("Stashes, 3");
    expect(heading.getAttribute("aria-expanded")).toBe("true");
    const worktrees = headingButtons("Worktrees");
    expect(worktrees.length).toBe(1);
    expect((worktrees[0]!.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    expect(rowNames().map((name) => name.split(", commit ")[0])).toEqual(["stash@{0}, On main: Try the new parser", "stash@{1}, WIP on main: a1b2c3d4e5f6 Update the guide", "stash@{2}, Crafted entry"]);
    expect(rowNames().map((name, i) => name.includes(`, commit ${[W0, W1, W2][i]}, `))).toEqual([true, true, true]);
    expect(rows().map((r) => text(r).includes(r.getAttribute("aria-label")!.split(", ")[0]!))).toEqual([true, true, true]);
  });

  test("an empty list shows its empty text", async () => {
    await mount(stashWorld([]));
    expect(groupHeading().getAttribute("aria-label")).toBe("Stashes, 0");
    expect(text(groupHeading().parentElement!).includes("No stash entries")).toBe(true);
  });

  test("the group is one Tab stop with roving focus: ArrowDown, ArrowUp, Home, and End", async () => {
    await focusedList();
    expect(stashList().tabIndex).toBe(0);
    expect(rows().map((r) => r.getAttribute("tabindex") === "0")).toEqual([false, false, false]);
    const moves: [string, string][] = [
      ["ArrowDown", "stash@{1}"],
      ["End", "stash@{2}"],
      ["ArrowDown", "stash@{2}"],
      ["ArrowUp", "stash@{1}"],
      ["Home", "stash@{0}"],
      ["ArrowUp", "stash@{0}"],
    ];
    const seen: string[] = [];
    for (const [key] of moves) {
      await press(stashList(), key);
      seen.push((activeRow() ?? "").split(", ")[0]!);
    }
    expect(seen).toEqual(moves.map(([, selector]) => selector));
    expect(selectedRows().map((name) => name.split(", ")[0])).toEqual(["stash@{0}"]);
  });

  test("Enter on a row opens nothing and sends nothing (M5)", async () => {
    const double = await focusedList();
    await press(stashList(), "Enter");
    expect(menu() === null).toBe(true);
    expect(sent(double, "reviewWorkbench").length).toBe(0);
  });

  // T108 (plan.md D10): the virtual list. The sizing pattern of `references-sidebar.test.tsx` "virtual tree": `stubLayout` sizes the `data-references-scroll` element.
  describe("virtual list (T108)", () => {
    // happy-dom has no layout, so its rects ignore the scroll position. A browser moves the list rect up by the scroll offset.
    // `offset` is the height of the content above the list inside the scroll element. The scroll range grows by it.
    let offset = 0;
    const OFFSET = 120;
    const rect = HTMLElement.prototype.getBoundingClientRect;
    const proto = HTMLElement.prototype;
    let saved: (readonly ["scrollHeight" | "scrollTop", PropertyDescriptor])[] = [];
    const tops = new WeakMap<Element, number>();
    // The `getBoundingClientRect` stub has no layout, so the observer stub gives the callbacks and their targets.
    type Observed = { callback: ResizeObserverCallback; targets: Set<Element> };
    const observers = new Set<Observed>();
    class FakeResizeObserver {
      readonly observed: Observed;
      constructor(callback: ResizeObserverCallback) {
        this.observed = { callback, targets: new Set() };
        observers.add(this.observed);
      }
      observe(target: Element) {
        this.observed.targets.add(target);
      }
      unobserve(target: Element) {
        this.observed.targets.delete(target);
      }
      disconnect() {
        observers.delete(this.observed);
      }
    }
    let savedObserver: unknown;
    beforeAll(() => {
      HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
        const scroll = this.getAttribute("role") === "listbox" ? this.closest<HTMLElement>("[data-references-scroll]") : null;
        return scroll === null ? rect.call(this) : new DOMRect(0, offset - scroll.scrollTop, 0, 0);
      };
      saved = (["scrollHeight", "scrollTop"] as const).map((key) => [key, Object.getOwnPropertyDescriptor(proto, key)!] as const);
      const baseHeight = saved[0]![1].get!;
      Object.defineProperty(proto, "scrollHeight", { configurable: true, get: function (this: Element) { return baseHeight.call(this) + (this.hasAttribute("data-references-scroll") ? offset : 0); } });
      Object.defineProperty(proto, "scrollTop", {
        configurable: true,
        get: function (this: Element) {
          return tops.get(this) ?? 0;
        },
        set: function (this: Element, value: number) {
          tops.set(this, Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight)));
        },
      });
      savedObserver = globalThis.ResizeObserver;
      globalThis.ResizeObserver = FakeResizeObserver as never;
    });
    beforeEach(() => void (offset = OFFSET));
    afterAll(() => {
      HTMLElement.prototype.getBoundingClientRect = rect;
      for (const [key, descriptor] of saved) Object.defineProperty(proto, key, descriptor);
      globalThis.ResizeObserver = savedObserver as never;
    });

    const oidAt = (position: number) => position.toString(16).padStart(40, "c");
    const many = (n: number) => Array.from({ length: n }, (_, position) => entry(oidAt(position), position, `Entry ${position}`, [A, I0]));
    const selectorOf = (name: string | null) => (name ?? "").split(", ")[0]!;
    const mounted = (selector: string) => rows().some((r) => selectorOf(r.getAttribute("aria-label")) === selector);
    /** `aria-activedescendant` names a mounted `option` of the list. */
    function activeOption(): string {
      const id = stashList().getAttribute("aria-activedescendant") ?? "";
      const element = document.getElementById(id);
      if (element === null || element.getAttribute("role") !== "option" || !stashList().contains(element)) throw new Error(`aria-activedescendant "${id}" names no mounted option`);
      return selectorOf(element.getAttribute("aria-label"));
    }
    const scroller = () => stashList().closest<HTMLElement>("[data-references-scroll]")!;

    test("with 200 entries, every row renders (T108)", async () => {
      await focusedList(stashWorld(many(200)));
      expect(groupHeading().getAttribute("aria-label")).toBe("Stashes, 200");
      expect(rows().length).toBe(200);
      expect(activeOption()).toBe("stash@{0}");
    });

    test("with 201 entries, the list is virtual (T108)", async () => {
      await focusedList(stashWorld(many(201)));
      expect(rows().length < 201).toBe(true);
      expect(activeOption()).toBe("stash@{0}");
    });

    test("with 10,000 entries, the DOM holds fewer rows than the list, and the roles and the Tab stop stay (T108)", async () => {
      await focusedList(stashWorld(many(10_000)));
      expect(groupHeading().getAttribute("aria-label")).toBe("Stashes, 10000");
      const count = rows().length;
      expect(count > 0 && count < 100).toBe(true);
      expect(stashList().tabIndex).toBe(0);
      expect(rows().every((r) => r.getAttribute("tabindex") !== "0")).toBe(true);
      expect(activeOption()).toBe("stash@{0}");
      expect(selectedRows().map(selectorOf)).toEqual(["stash@{0}"]);
      expect(mounted("stash@{9999}")).toBe(false);
    });

    test("End and Home move the active row across unmounted rows, scroll it in, and keep it mounted (T108)", async () => {
      await focusedList(stashWorld(many(10_000)));
      await press(stashList(), "End");
      expect(activeOption()).toBe("stash@{9999}");
      expect([stashRow("stash@{9999}").getAttribute("aria-posinset"), stashRow("stash@{9999}").getAttribute("aria-setsize")]).toEqual(["10000", "10000"]);
      // The window moved: the neighbor of the last row is mounted and the first row is not.
      expect([mounted("stash@{9998}"), mounted("stash@{0}")]).toEqual([true, false]);
      // The row sits below the content above the list, inside the visible window of the scroll element.
      const height = parseFloat(stashRow("stash@{9999}").style.height);
      expect(stashRow("stash@{9999}").style.transform).toBe(`translateY(${9999 * height}px)`);
      const { scrollTop, clientHeight } = scroller();
      expect([scrollTop <= offset + 9999 * height, offset + 10_000 * height <= scrollTop + clientHeight]).toEqual([true, true]);
      await press(stashList(), "ArrowUp");
      expect(activeOption()).toBe("stash@{9998}");
      await press(stashList(), "Home");
      expect(activeOption()).toBe("stash@{0}");
      expect([mounted("stash@{1}"), mounted("stash@{9998}")]).toEqual([true, false]);
      await press(stashList(), "ArrowDown");
      expect(activeOption()).toBe("stash@{1}");
      expect(selectedRows().map(selectorOf)).toEqual(["stash@{1}"]);
    });

    test("the active row stays mounted when the list scrolls away from it (T108)", async () => {
      await focusedList(stashWorld(many(10_000)));
      await press(stashList(), "End");
      expect(activeOption()).toBe("stash@{9999}");
      await act(async () => scroller().scrollTo({ top: 0 }));
      await settle();
      expect(mounted("stash@{0}")).toBe(true);
      expect(activeOption()).toBe("stash@{9999}");
      expect(rows().length < 100).toBe(true);
    });

    test("an element above the list that mounts later and then changes height moves the window (T108)", async () => {
      await focusedList(stashWorld(many(10_000)));
      const height = parseFloat(rows()[0]!.style.height);
      const late = document.createElement("div");
      scroller().prepend(late);
      try {
        // A render of the group observes the elements above the list again.
        await press(stashList(), "ArrowDown");
        await act(async () => scroller().scrollTo({ top: offset + 5000 * height }));
        await settle();
        expect([mounted("stash@{5000}"), mounted("stash@{4900}")]).toEqual([true, false]);
        const watching = [...observers].filter((o) => o.targets.has(late));
        expect(watching.length).toBe(1);
        offset += 100 * height;
        await act(async () => {
          for (const o of watching) o.callback([], {} as ResizeObserver);
        });
        await settle();
        expect([mounted("stash@{4900}"), mounted("stash@{5000}")]).toEqual([true, false]);
        expect(stashRow("stash@{4900}").style.transform).toBe(`translateY(${4900 * height}px)`);
      } finally {
        late.remove();
      }
    });

    test("the menu and Delete of a virtual row target its entry by OID (T108)", async () => {
      const double = await focusedList(stashWorld(many(10_000)));
      await press(stashList(), "End");
      await press(stashList(), "ArrowUp");
      await press(stashList(), "F10", { shiftKey: true });
      expect(menuName()).toBe("stash@{9998}");
      await press(document.activeElement!, "Escape");
      await act(async () => stashList().focus());
      await press(stashList(), "Delete");
      expect(sent(double, "reviewWorkbench").filter((p) => p.action === "stash-drop")).toEqual([{ action: "stash-drop", stash: oidAt(9998) }]);
      await rightClick(stashRow("stash@{9995}"));
      expect(menuName()).toBe("stash@{9995}");
      expect(activeOption()).toBe("stash@{9995}");
      // The case walks a list of 10,000 stashes. It takes up to 5.9 s on a busy computer, above the 5 s Bun default.
    }, 30_000);
  });
});

describe("row menu (spec FR-004, FR-006; plan.md D10)", () => {
  test("Shift+F10 and the ContextMenu key open the menu of the active row", async () => {
    await focusedList();
    await press(stashList(), "ArrowDown");
    await press(stashList(), "F10", { shiftKey: true });
    expect(menuName()).toBe("stash@{1}");
    expect(menuGroups()).toEqual([["Apply", "Pop", "Create branch from stash…"], ["Copy commit ID"], ["Drop stash…"]]);
    const drop = menuItem("Drop stash…");
    expect(drop.getAttribute("aria-keyshortcuts")).toBe("Delete");
    expect(text(drop).endsWith("Del")).toBe(true);
    expect(drop.getAttribute("data-danger")).toBe("true");
    await press(document.activeElement!, "Escape");
    expect(menu() === null).toBe(true);
    await act(async () => stashList().focus());
    await press(stashList(), "ContextMenu");
    expect(menuName()).toBe("stash@{1}");
  });

  test("on an entry that is not stash-like, Apply, Pop, Create branch, and Drop stay focusable and state the reason", async () => {
    await focusedList();
    await press(stashList(), "End");
    await press(stashList(), "F10", { shiftKey: true });
    expect(menuName()).toBe("stash@{2}");
    const states = ["Apply", "Pop", "Create branch from stash…", "Copy commit ID", "Drop stash…"].map((label) => {
      const item = menuItem(label);
      return [label, item.getAttribute("aria-disabled") === "true", describedText(item)];
    });
    expect(states).toEqual([
      ["Apply", true, NOT_STASH_LIKE],
      ["Pop", true, NOT_STASH_LIKE],
      ["Create branch from stash…", true, NOT_STASH_LIKE],
      ["Copy commit ID", false, ""],
      ["Drop stash…", true, NOT_STASH_LIKE],
    ]);
    const first = menuItem("Apply");
    await act(async () => first.focus());
    expect(document.activeElement === first).toBe(true);
  });
});

describe("Drop (spec FR-004, FR-021)", () => {
  test("Delete opens the drop review; the alert dialog names the entry, focuses Cancel first, and Enter does not drop", async () => {
    const double = await focusedList();
    await press(stashList(), "ArrowDown");
    await press(stashList(), "Delete");
    expect(sent(double, "reviewWorkbench").filter((p) => p.action === "stash-drop")).toEqual([{ action: "stash-drop", stash: W1 }]);
    await answerReview(double, "stash-drop", { selector: "stash@{1}", message: STASH_1.message });
    const dialog = alertDialog();
    if (dialog === null) throw new Error("no alert dialog");
    const body = text(dialog);
    expect(["Drop stash@{1}?", "Arbareto drops this stash entry:", "stash@{1}", STASH_1.message, W1, "Arbareto cannot restore a dropped entry. Git can store it again by its commit ID, until Git removes unreachable objects."].map((part) => body.includes(part))).toEqual([true, true, true, true, true, true]);
    expect([...dialog.querySelectorAll("button")].map((b) => text(b))).toEqual(["Cancel", "Drop stash"]);
    expect(text(document.activeElement ?? document.body)).toBe("Cancel");
    await press(document.activeElement!, "Enter");
    expect(double.count("runWorkbench")).toBe(0);
    await press(alertDialog() ?? document.body, "Escape");
    expect(alertDialog() === null).toBe(true);
    expect(double.count("runWorkbench")).toBe(0);
  });
});

describe("Apply and Pop popover (spec FR-015; plan.md M8)", () => {
  test("Restore staged changes is checked on each open", async () => {
    const double = await focusedList();
    await press(stashList(), "F10", { shiftKey: true });
    await click(menuItem("Apply"));
    await answerReview(double, "stash-apply", { selector: "stash@{0}", message: STASH_0.message, localChanges: false });
    const first = popover();
    if (first === null) throw new Error("no Apply popover");
    expect(text(first).includes("Apply stash@{0}")).toBe(true);
    const box = checkbox("Restore staged changes", first);
    expect(checked(box)).toBe(true);
    expect(sent(double, "reviewWorkbench").every((p) => p.action !== "stash-apply" || p.restoreIndex === true)).toBe(true);
    await click(box);
    expect(checked(checkbox("Restore staged changes", popover()!))).toBe(false);
    await press(document.activeElement!, "Escape");
    expect(popover() === null).toBe(true);
    await act(async () => stashList().focus());
    await press(stashList(), "F10", { shiftKey: true });
    await click(menuItem("Pop"));
    await answerReview(double, "stash-pop", { selector: "stash@{0}", message: STASH_0.message, localChanges: false });
    const second = popover();
    if (second === null) throw new Error("no Pop popover");
    expect(text(second).includes("Pop stash@{0}")).toBe(true);
    expect(checked(checkbox("Restore staged changes", second))).toBe(true);
  });
});

describe("Create branch popover (spec FR-023; plan.md D10 0.1.8 flow, T118)", () => {
  test("the open sends one nameless review and focuses the name field; typing sends no review; Create branch sends one run with the name", async () => {
    const double = await focusedList();
    await press(stashList(), "F10", { shiftKey: true });
    await click(menuItem("Create branch from stash…"));
    const field = popover()?.querySelector<HTMLInputElement>("input:not([type])") ?? null;
    if (field === null) throw new Error("no Create branch name field");
    const opened = [sent(double, "reviewWorkbench").filter((p) => p.action === "stash-branch"), document.activeElement === field];
    await answerReview(double, "stash-branch", { selector: "stash@{0}", message: STASH_0.message, start: A });
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "topic");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    await click(button("Create branch (Ctrl+Enter)"));
    expect([opened, sent(double, "reviewWorkbench").filter((p) => p.action === "stash-branch").length, sent(double, "runWorkbench")]).toEqual([
      [[{ action: "stash-branch", stash: W0, name: null }], true],
      1,
      [{ workbenchToken: TOKEN, start: true, name: "topic" }],
    ]);
  });
});

describe("Stash panel (spec FR-003, FR-011, FR-012)", () => {
  test("the check boxes start cleared on each open, and Stash staged changes only clears and disables the two others", async () => {
    const double = await mount();
    await click(button("Stash changes"));
    expect(headings().includes("Stash changes")).toBe(true);
    const message = [...document.querySelectorAll<HTMLTextAreaElement>("textarea")].filter((t) => t.getAttribute("aria-label") === "Message" || (t.labels?.[0] !== undefined && text(t.labels[0]) === "Message"));
    expect(message.length).toBe(1);
    expect(message[0]!.getAttribute("spellcheck")).toBe("false");
    const names = ["Include untracked files", "Keep staged changes", "Stash staged changes only"];
    expect(names.map((n) => checked(checkbox(n)))).toEqual([false, false, false]);
    await click(checkbox("Include untracked files"));
    await click(checkbox("Keep staged changes"));
    expect(names.map((n) => checked(checkbox(n)))).toEqual([true, true, false]);
    await click(checkbox("Stash staged changes only"));
    expect(names.map((n) => [checked(checkbox(n)), disabled(checkbox(n))])).toEqual([
      [false, true],
      [false, true],
      [true, false],
    ]);
    expect(text(document.body).includes('Not available with "Stash staged changes only".')).toBe(true);
    expect(text(document.body).includes("The unstaged changes stay in the working files.")).toBe(true);
    expect(sent(double, "reviewWorkbench").filter((p) => p.action === "stash-push").at(-1)).toEqual({ action: "stash-push", message: null, includeUntracked: false, keepIndex: false, staged: true });
    await click(button("Close stash panel"));
    await click(button("Stash changes"));
    expect(names.map((n) => [checked(checkbox(n)), disabled(checkbox(n))])).toEqual([
      [false, false],
      [false, false],
      [false, false],
    ]);
  });
});

describe("History stash row (spec FR-005; plan.md D10, M3)", () => {
  test("the row of position 0 gets a stash group named by its selector", async () => {
    await mount();
    await keyMenu(W0);
    expect(menu() !== null).toBe(true);
    const stash = labelledGroups().filter((g) => g.label === "stash@{0}");
    expect(stash.map((g) => g.items)).toEqual([["Apply", "Pop", "Create branch from stash…", "Drop stash…"]]);
    await press(document.activeElement!, "Escape");
    await keyMenu(A);
    expect(labelledGroups().some((g) => g.label.startsWith("stash@{"))).toBe(false);
    expect(option(W0).querySelectorAll('[tabindex="0"]').length).toBe(0);
  });

  test("a stash label row whose commit is not position 0 of the last list gets no stash group", async () => {
    const double = await mount(stashWorld([entry(W1, 0, STASH_1.message, [B, I1]), { ...STASH_0, position: 1, selector: "stash@{1}" }]));
    expect(double.count("readStashes") > 0).toBe(true);
    await keyMenu(W0);
    expect(menu() !== null).toBe(true);
    expect(labelledGroups().some((g) => g.label.startsWith("stash@{"))).toBe(false);
  });
});

describe("details of a selected entry (spec FR-009, FR-010; plan.md D5, U-3 option A)", () => {
  test("a selected entry shows three lists, each read through its stash view", async () => {
    const double = await mount();
    await click(stashRow("stash@{0}"));
    expect(selectedRows().map((name) => name.split(", ")[0])).toEqual(["stash@{0}"]);
    const reads = sent(double, "readCommitChanges").map((p) => `${p.viewId === VIEWS.working ? "working" : p.viewId === VIEWS.staged ? "staged" : p.viewId === VIEWS.untracked ? "untracked" : "history"}:${p.oid}`);
    expect([`working:${W0}`, `staged:${I0}`, `untracked:${U0}`].map((read) => reads.includes(read))).toEqual([true, true, true]);
    const shown = headings();
    expect(["Staged changes", "Working-file changes", "Untracked files"].map((h) => shown.some((s) => s.startsWith(h)))).toEqual([true, true, true]);
  });

  test("an entry without parent 3 shows the empty text in place of the untracked list", async () => {
    const double = await focusedList();
    await press(stashList(), "ArrowDown");
    await settle();
    const reads = sent(double, "readCommitChanges").map((p) => `${p.viewId}:${p.oid}`);
    expect([reads.includes(`${VIEWS.working}:${W1}`), reads.includes(`${VIEWS.staged}:${I1}`), reads.some((r) => r.startsWith(`${VIEWS.untracked}:`) && !r.endsWith(U0))]).toEqual([true, true, false]);
    expect(text(document.body).includes("This entry holds no untracked files.")).toBe(true);
  });

  test("the facts show Author, Date, and Parents; only parent 1 is a commit link (user decision 2026-12-06)", async () => {
    await mount();
    await click(stashRow("stash@{0}"));
    const box = document.querySelector('[data-slot="stash-details"] dl')!;
    const labels = [...box.querySelectorAll("dt")].map((d) => text(d));
    const values = Object.fromEntries([...box.querySelectorAll("dt")].map((d) => [text(d), d.nextElementSibling as HTMLElement]));
    // The relative part depends on the clock, so the case checks the absolute part and the form only.
    const date = text(values.Date!);
    const absolute = `${LOCAL_DATE.format(STASH_0.time * 1000)} (`;
    const links = [...values.Parents!.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
    const time = values.Date!.querySelector("time")?.getAttribute("dateTime");
    expect([labels, text(values.Author!), date.startsWith(absolute) && date.endsWith(")"), time, links, text(values.Parents!).includes(I0.slice(0, 12))]).toEqual([
      ["Entry", "ID", "Author", "Date", "Parents"],
      "A <a@example.invalid>",
      true,
      new Date(STASH_0.time * 1000).toISOString().replace(/\.\d{3}Z$/, "Z"),
      [A],
      true,
    ]);
  });

  test("an entry that is not stash-like shows the reason in place of the three lists", async () => {
    const double = await focusedList();
    await press(stashList(), "End");
    await settle();
    expect(sent(double, "readCommitChanges").some((p) => p.oid === W2)).toBe(false);
    expect(text(document.body).includes(NOT_STASH_LIKE)).toBe(true);
  });
});

// ---- Second WP6 review (T087) ----

const details = () => document.querySelector<HTMLElement>('[data-slot="stash-details"]');
const facts = () => [...(details()?.querySelectorAll("dd") ?? [])].map((d) => text(d));
const historyRows = () => [...document.querySelectorAll<HTMLElement>('section[aria-label="History"] [role="option"]')];
const historyListBox = () => document.querySelector<HTMLElement>('section[aria-label="History"] [data-history-list]')!;
const refreshButton = () => [...document.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? "").startsWith("Refresh"))!;
async function refreshWith(world: World, entries: unknown[]) {
  world.answers.readStashes = () => succeeded({ entries, complete: true, views: VIEWS });
  await click(refreshButton());
  for (let i = 0; i < 6; i++) await settle();
}
const W3 = "b0b0b0b0b0b0".padEnd(40, "b");
const I3 = "b1b1b1b1b1b1".padEnd(40, "c");
const U3 = "b2b2b2b2b2b2".padEnd(40, "d");

describe("details lifetime (spec FR-009; T087 M1, M2)", () => {
  test("Parent 1 closes the details also when its commit is already the selected History row", async () => {
    await mount();
    await click(stashRow("stash@{0}"));
    await click(details()!.querySelector<HTMLElement>(`button[aria-label="${A}"]`)!);
    await settle();
    expect(details()).toBeNull();
    await click(stashRow("stash@{0}"));
    expect(details()).not.toBeNull();
    await click(details()!.querySelector<HTMLElement>(`button[aria-label="${A}"]`)!);
    await settle();
    expect(details()).toBeNull();
  });

  // Control: drop `setStashShown(null)` in `detailsOf`, and this case turns red.
  test("a 026 match of the selected commit closes the details", async () => {
    const double = await mount();
    await click(historyRows().find((r) => r.dataset.rowId === A)!);
    const list = historyListBox();
    await act(async () => list.focus());
    await press(list, "F", { key: "F", ctrlKey: true, shiftKey: true });
    await answer(double.pending("searchFiles")!, succeeded({ installationId: crypto.randomUUID(), fixed: "pass", regex: "pass" }));
    const field = document.querySelector<HTMLInputElement>('[data-slot="search-view"] input[aria-label="Text to find"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "x");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await press(field, "Enter");
    const call = double.pending("searchFiles")!;
    const { scope } = call.args[1] as { scope: { kind: string } };
    expect(scope.kind).toBe("commit");
    const groups = [{ pathBytes: b64("a.ts"), pathText: "a.ts", matches: [{ line: 1, column: 1, lineBytes: b64("x"), shortened: false }] }];
    await answer(call, succeeded({ searchId: crypto.randomUUID(), scope, groups, matchCount: 1, fileCount: 1, state: { kind: "complete" }, stderrText: null }));
    await click(stashRow("stash@{0}"));
    expect(details()).not.toBeNull();
    await press(field, "F3");
    await settle();
    expect(details()).toBeNull();
  });

  test("a click on the selected History row closes the details", async () => {
    await mount();
    await click(historyRows()[1]!);
    await click(stashRow("stash@{0}"));
    expect(details()).not.toBeNull();
    await click(historyRows()[1]!);
    expect(details()).toBeNull();
  });

  test("End on the selected last History row closes the details", async () => {
    await mount();
    await press(historyListBox(), "End");
    await settle();
    await click(stashRow("stash@{0}"));
    expect(details()).not.toBeNull();
    await press(historyListBox(), "End");
    await settle();
    expect(details()).toBeNull();
  });

  test("after a push, the details show the current selector of the shown entry", async () => {
    const world = stashWorld();
    await mount(world);
    await click(stashRow("stash@{0}"));
    expect(facts()[0]).toBe("stash@{0}");
    await refreshWith(world, [entry(W3, 0, "On main: newer", [A, I3]), { ...STASH_0, position: 1, selector: "stash@{1}" }, { ...STASH_1, position: 2, selector: "stash@{2}" }]);
    expect(facts().slice(0, 2)).toEqual(["stash@{1}", W0]);
  });

  test("a shown entry that left the list hides the details", async () => {
    const world = stashWorld();
    await mount(world);
    await click(stashRow("stash@{0}"));
    await refreshWith(world, [{ ...STASH_1, position: 0, selector: "stash@{0}" }]);
    expect(details()).toBeNull();
  });
});

// Track 27 UX8 and UX20e.
const branchRow = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((r) => (r.getAttribute("aria-label") ?? "").startsWith(name))!;
const selectedHistory = () => historyRows().filter((r) => r.getAttribute("aria-selected") === "true").map((r) => r.dataset.rowId);
describe("a commit click and the highlight while stash details show (track 27 UX8, UX20e)", () => {
  test("a branch click selects its commit and closes the details, also for the row that is already selected; the focus stays on the branch", async () => {
    await mount();
    for (let round = 0; round < 2; round++) {
      await click(stashRow("stash@{0}"));
      expect(details()).not.toBeNull();
      const row = branchRow("main");
      row.focus();
      await click(row);
      await settle();
      expect(details()).toBeNull();
      expect(selectedHistory()).toEqual([A]);
      expect(document.activeElement === row).toBe(true);
    }
  });

  test("a stash click wins over an older branch click that still reads", async () => {
    const world = stashWorld();
    await mount(world);
    const rows = world.answers.readHistoryRows!;
    let release = () => {};
    world.answers.readHistoryRows = (args) => ("oid" in (args[1] as { at: object }).at ? new Promise((resolve) => (release = () => resolve(rows(args)))) : rows(args));
    await click(branchRow("main"));
    world.answers.readHistoryRows = rows;
    await click(stashRow("stash@{0}"));
    await act(async () => release());
    for (let i = 0; i < 3; i++) await settle();
    expect(details()).not.toBeNull();
  });

  test("the rows of a multi-selection are not selected while the details show", async () => {
    await mount();
    await click(historyRows()[3]!);
    await act(async () => void historyRows()[4]!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true })));
    await settle();
    expect(selectedHistory()).toHaveLength(2);
    await click(stashRow("stash@{0}"));
    expect(selectedHistory()).toEqual([]);
  });

  test("a branch whose commit the list does not hold gives the notice and keeps the details", async () => {
    const world = stashWorld();
    world.branches.push({ name: "zzz", objectId: "9".repeat(40), upstream: null, upstreamObjectId: null, track: { state: "none" }, current: false });
    await mount(world);
    await click(stashRow("stash@{0}"));
    await click(branchRow("zzz"));
    await settle();
    expect(text(document.querySelector('[data-slot="nav-notice"]')!)).toContain("Commit 999999999999 is not in the shown history.");
    expect(details()).not.toBeNull();
  });

  test("Back to the row that is already selected closes the details too", async () => {
    await mount();
    await click(historyRows()[2]!);
    await click(historyRows()[3]!);
    await click(stashRow("stash@{0}"));
    expect(details()).not.toBeNull();
    await click(button("Back"));
    await settle();
    expect(details()).toBeNull();
    await click(stashRow("stash@{0}"));
    await click(branchRow("main"));
    await settle();
    expect(details()).toBeNull();
  });

  test("Parent 1 moves the focus to the History list, because its link leaves", async () => {
    await mount();
    await click(stashRow("stash@{0}"));
    const link = details()!.querySelector<HTMLElement>(`button[aria-label="${A}"]`)!;
    link.focus();
    await click(link);
    await settle();
    expect(document.activeElement === historyListBox()).toBe(true);
  });

  test("no History row is selected while the details show; the kept row is selected again when they close", async () => {
    const world = stashWorld();
    await mount(world);
    await click(historyRows()[1]!);
    const kept = selectedHistory();
    expect(kept).toHaveLength(1);
    await click(stashRow("stash@{0}"));
    expect(selectedHistory()).toEqual([]);
    expect(historyListBox().querySelectorAll('[aria-selected="true"]')).toHaveLength(0);
    // The entry leaves the list, so its details close without a click in History.
    await refreshWith(world, [{ ...STASH_1, position: 0, selector: "stash@{0}" }]);
    expect(details()).toBeNull();
    expect(selectedHistory()).toEqual(kept);
  });
});

describe("details keyboard and board 03 (plan.md D5; T087 M3)", () => {
  test("the lists show no Filter files field and no layout buttons", async () => {
    await mount();
    await click(stashRow("stash@{0}"));
    const names = [...details()!.querySelectorAll<HTMLElement>("input, button")].map((e) => e.getAttribute("aria-label") ?? "");
    expect(names.filter((n) => n === "Filter files" || n === "Tree layout" || n === "Flat layout")).toEqual([]);
  });

  test("F6 stops once at the entry facts and once at the active list, also with the Index row selected", async () => {
    await mount();
    await click(historyRows()[1]!);
    await click(stashRow("stash@{0}"));
    const lists = () => [...details()!.querySelectorAll<HTMLElement>('[data-slot="changed-files"]')];
    const working = () => lists().find((l) => text(l).startsWith("Working-file changes"))!;
    expect(document.querySelectorAll('[data-section="changedFiles"]').length).toBe(1);
    await act(async () => historyListBox().focus());
    await press(historyListBox(), "F6");
    expect(document.activeElement?.closest('[data-section="commitDetails"]')).not.toBeNull();
    expect(details()!.contains(document.activeElement)).toBe(true);
    await press(document.activeElement!, "F6");
    expect(working().contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute("role")).toBe("treeitem");
    await press(document.activeElement!, "F6");
    expect(document.querySelector('[data-slot="history-diff"]')!.contains(document.activeElement)).toBe(true);
    expect(text(document.querySelector('[data-slot="history-diff"]')!).includes("lexer.ts")).toBe(true);
  });
});

describe("diff start (plan.md D5; T087 L4)", () => {
  test("an entry with only untracked files starts the diff on the untracked list", async () => {
    const world = stashWorld([entry(W3, 0, "On main: only new files", [A, I3, U3])]);
    const readParts = world.answers.readCommitChanges!;
    const EMPTY: Record<string, string[]> = { [`${VIEWS.working}:${W3}`]: [], [`${VIEWS.staged}:${I3}`]: [], [`${VIEWS.untracked}:${U3}`]: ["notes/only-new.md"] };
    world.answers.readCommitChanges = (args) => {
      const payload = args[1] as { viewId: string; oid: string };
      const paths = EMPTY[`${payload.viewId}:${payload.oid}`];
      if (paths === undefined) return readParts(args);
      const parents = payload.viewId === VIEWS.untracked ? [] : [A];
      return succeeded({ changesId: fixtureId(0x1680 + Object.keys(EMPTY).indexOf(`${payload.viewId}:${payload.oid}`)), viewId: payload.viewId, oid: payload.oid, parents, base: parents.length === 0 ? { kind: "empty-tree", oid: EMPTY_TREE } : { kind: "parent", index: 0, oid: A }, files: paths.map((path, fileId) => ({ fileId, status: "added", pathBytes: b64(path), kind: "file" })), completeness: { state: "complete" } });
    };
    await mount(world);
    await click(stashRow("stash@{0}"));
    await settle();
    expect(text(document.querySelector('[data-slot="history-diff"]')!).includes("only-new.md")).toBe(true);
  });
});
