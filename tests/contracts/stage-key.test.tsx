// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, test } from "bun:test";
import { act, useState, type Dispatch, type SetStateAction } from "react";
import type { ChangeEntry } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";

printOrigin("../../src/frontend/changes/ChangesPane.tsx", import.meta.dir);
registerDom();
const { renderToStaticMarkup } = await import("react-dom/server");
const { createRoot } = await import("react-dom/client");
const { ChangesPane } = await import("../../src/frontend/changes/ChangesPane");

// plan.md "Task flow and command placement" (Stage or unstage), "Long text", and "Keyboard and focus" (Stage key row).
// Feature 004 T042 moves these 001 tests to the Commit view lists (plan.md P5 risk). The Changes list holds the conflicted, unstaged, and untracked
// entries in one tree, and the Staged list the staged entries (spec FR-029, FR-030). The flat layout with an open Untracked section shows every entry as a row.
const HELP = "Arrow keys show a file. Space stages or unstages it.";

const entry = (category: ChangeEntry["category"], path: string): ChangeEntry => ({
  entryId: crypto.randomUUID(),
  category,
  path,
  pathBytes: Buffer.from(path).toString("base64"),
});
const entries = [entry("unstaged", "src/a.ts"), entry("unstaged", "src/b.ts"), entry("untracked", "notes.txt"), entry("staged", "src/a.ts")];
const render = () => renderToStaticMarkup(<ChangesPane entries={entries} selection={null} onSelect={() => {}} onFileAction={() => new Promise(() => {})} layout="flat" untrackedOpen />);

const attr = (attrs: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(attrs)?.[1];
function textById(html: string, id: string): string {
  const open = new RegExp(`<(\\w+)\\b[^>]*\\sid="${id}"[^>]*>`).exec(html);
  expect(open).not.toBeNull();
  return html.slice(open!.index + open![0].length, html.indexOf(`</${open![1]}>`, open!.index)).replace(/<[^>]+>/g, "");
}
// The accessible name of an element: its `aria-label`, or the text of its `aria-labelledby` targets.
const nameOf = (html: string, attrs: string) => attr(attrs, "aria-label") ?? (attr(attrs, "aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => textById(html, id)).join(" ");

describe("Changes help line", () => {
  test("the list shows no visible help line: the text stays hidden as the tree description (004 plan.md D15 Commit view texts)", () => {
    const html = render();
    const line = [...html.matchAll(/<(\w+)\b([^>]*)>([^<]*)<\/\1>/g)].filter((m) => m[3] === HELP);
    expect(line).toHaveLength(1);
    expect(line[0]![2]).toMatch(/\shidden=""/);
  });

  test("the Changes tree carries the help text as its accessible description, and the Staged tree does not", () => {
    const html = render();
    const listboxes = [...html.matchAll(/<\w+\b([^>]*\srole="tree"[^>]*)>/g)].map((m) => m[1]!);
    for (const name of ["Changes", "Staged"]) expect(listboxes.some((attrs) => nameOf(html, attrs).includes(name))).toBe(true);
    const described = listboxes.filter((attrs) => (attr(attrs, "aria-describedby") ?? "").split(/\s+/).filter(Boolean).some((id) => textById(html, id).includes(HELP)));
    expect(described).toHaveLength(1);
    expect(nameOf(html, described[0]!)).toContain("Changes");
  });
});

describe("stage bar slot", () => {
  const STAGE_BAR = <button type="button">stage bar double</button>;
  const renderWith = (sideBySide: boolean) =>
    renderToStaticMarkup(<ChangesPane entries={entries} selection={null} onSelect={() => {}} onFileAction={never} stageBar={STAGE_BAR} sideBySide={sideBySide} layout="flat" untrackedOpen />);

  test("the slot sits between Changes and Staged in the lane and in the file band", () => {
    for (const sideBySide of [false, true]) {
      const html = renderWith(sideBySide);
      const order = [html.indexOf(">Changes<"), html.indexOf(">Untracked<"), html.indexOf("stage bar double"), html.indexOf(">Staged<")];
      expect(order.every((i) => i >= 0)).toBe(true);
      expect(order).toEqual(order.toSorted((a, b) => a - b));
    }
  });

  test("the slot holds one row-button row with the 32/36 DIP stage bar height", () => {
    const html = renderWith(false);
    // The opening tag of the element that directly holds the injected button.
    const before = html.slice(0, html.indexOf('<button type="button">stage bar double'));
    const parent = before.slice(before.lastIndexOf("<"));
    expect(parent).toContain("--h-stage-bar");
  });

  test("without a stage bar, the pane shows no empty slot", () => {
    const html = renderToStaticMarkup(<ChangesPane entries={entries} selection={null} onSelect={() => {}} onFileAction={never} />);
    expect(html).not.toContain("--h-stage-bar");
  });
});

describe("file row path", () => {
  test("a Git path splits at the last slash only, so a backslash stays in the file name", () => {
    const path = "dir/a\\b.txt";
    const html = renderToStaticMarkup(<ChangesPane entries={[entry("unstaged", path)]} selection={null} onSelect={() => {}} onFileAction={never} layout="flat" />);
    const row = /<div\b[^>]*role="treeitem"[^>]*>([\s\S]*?)<\/div>/.exec(html)![1]!;
    expect([...row.matchAll(/<span class="[^"]*truncate[^"]*">([^<]*)<\/span>/g)].map((m) => m[1])).toEqual(["dir/", "a\\b.txt"]);
  });
});

// plan.md "Keyboard and focus", Stage key row. The harness owns the selection, as the workbench does.
// `onSelect` selects an entry and starts its comparison read, as Enter does. The harness then holds `comparisonId: null` until the test delivers the comparison.
// `onReason` feeds the T145 reason line. `onStatus` feeds the second live element of the status bar. `toolbarSuccess` takes a new object after each T202 button success.
type Direction = "stage" | "unstage" | "resolve";
type FileAction = { direction: Direction; comparisonId: string };
type FileActionResult = { state: "succeeded" } | { state: "failed" } | { state: "refused"; text: string };
type Selection = { entryId: string; comparisonId: string | null } | null;
type Flags = { fileActionRunning: boolean; operationRunning: boolean; modalOpen: boolean; menuOpen: boolean; toolbarSuccess: { entryId: string } | null };

const BUSY = "A file action is running. Wait for its result.";
const REFUSAL = "Stage file is unavailable: the file has a conflict";
// Feature 004 FR-104: conflicted entries are in the Conflicted section, not in Changes.
const LABEL: Record<ChangeEntry["category"], string> = { conflicted: "Conflicted", unstaged: "Changes", untracked: "Changes", staged: "Staged" };

const [unstagedA, unstagedB, untracked, stagedA] = entries as [ChangeEntry, ChangeEntry, ChangeEntry, ChangeEntry];
// Feature 005 spec FR-015: the lists sort by name, so "src/0.ts" keeps the conflicted entry first in the Changes list.
const conflicted = entry("conflicted", "src/0.ts");
const id = () => crypto.randomUUID();
const never = () => new Promise<FileActionResult>(() => {});

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});

async function mount(initial: Selection, initialList: ChangeEntry[] = [conflicted, ...entries]) {
  const actions: FileAction[] = [];
  // The `fileActionRunning` value of each harness render.
  const rendered: boolean[] = [];
  const reads: string[] = [];
  const reasons: (string | null)[] = [];
  const statuses: (string | null)[] = [];
  let respond: (action: FileAction) => Promise<FileActionResult> = never;
  let setSelection!: Dispatch<SetStateAction<Selection>>;
  let setFlags!: Dispatch<SetStateAction<Flags>>;
  let setList!: Dispatch<SetStateAction<ChangeEntry[]>>;
  function Harness() {
    const [selection, select] = useState<Selection>(initial);
    const [list, listed] = useState(initialList);
    setList = listed;
    const [flags, flag] = useState<Flags>({ fileActionRunning: false, operationRunning: false, modalOpen: false, menuOpen: false, toolbarSuccess: null });
    setSelection = select;
    setFlags = flag;
    rendered.push(flags.fileActionRunning);
    return (
      <ChangesPane
        entries={list}
        selection={selection}
        onSelect={(entryId: string) => {
          reads.push(entryId);
          select({ entryId, comparisonId: null });
        }}
        onFileAction={(action: FileAction) => (actions.push(action), respond(action))}
        onReason={(text: string | null) => void reasons.push(text)}
        onStatus={(text: string | null) => void statuses.push(text)}
        layout="flat"
        untrackedOpen
        stageBar={<button type="button">stage bar double</button>}
        {...flags}
      />
    );
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<Harness />));
  const unmount = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  unmounts.push(unmount);
  return {
    actions,
    rendered,
    reads,
    reasons,
    statuses,
    respond: (next: (action: FileAction) => Promise<FileActionResult>) => void (respond = next),
    // The comparison read of `entryId` arrives. It changes nothing when another entry is selected.
    arrive: (entryId: string, comparisonId: string) => act(async () => setSelection((s) => (s?.entryId === entryId ? { entryId, comparisonId } : s))),
    select: (selection: Selection) => act(async () => setSelection(selection)),
    flag: (fields: Partial<Flags>) => act(async () => setFlags((f) => ({ ...f, ...fields }))),
    // A flag change inside a running act scope. React renders it at the end of that scope.
    queueFlag: (fields: Partial<Flags>) => setFlags((f) => ({ ...f, ...fields })),
    // A reconcile read: a new snapshot gives `e` a new entryId, and the selection follows its category and path with a pending comparison (requests.ts `commit`).
    remap: async (e: ChangeEntry) => {
      const next = { ...e, entryId: id() };
      await act(async () => {
        setList((l) => l.map((x) => (x === e ? next : x)));
        setSelection((s) => (s?.entryId === e.entryId ? { entryId: next.entryId, comparisonId: null } : s));
      });
      return next;
    },
  };
}

// The accessible name: `aria-label`, else the text of the `aria-labelledby` targets, else the text content.
function accessibleName(element: Element): string {
  const label = element.getAttribute("aria-label");
  if (label !== null) return label;
  const ids = (element.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
  return ids.length > 0 ? ids.map((ref) => document.getElementById(ref)?.textContent ?? "").join(" ") : (element.textContent ?? "");
}
function option(e: ChangeEntry): HTMLElement {
  const boxes = [...document.querySelectorAll('[role="tree"]')].filter((box) => accessibleName(box).includes(LABEL[e.category]));
  expect(boxes).toHaveLength(1);
  const found = [...boxes[0]!.querySelectorAll('[role="treeitem"]')].filter((o) => accessibleName(o).includes(e.path));
  expect(found).toHaveLength(1);
  return found[0] as HTMLElement;
}
function heading(label: string): Element {
  const found = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')].filter((h) => (h.textContent ?? "").includes(label));
  expect(found).toHaveLength(1);
  return found[0]!;
}
const statusTexts = () => [...document.querySelectorAll('[role="status"]')].map((s) => s.textContent);

const focus = (element: HTMLElement) => act(async () => element.focus());
async function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  const code = key === " " ? "Space" : key;
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...init }));
    target.dispatchEvent(new KeyboardEvent("keyup", { key, code, bubbles: true, cancelable: true, ...init }));
  });
}
const space = (target: Element, init?: KeyboardEventInit) => press(target, " ", init);
// Space on the focused, selected entry, with an injected result.
async function spaceWith(e: ChangeEntry, result: FileActionResult) {
  const pane = await mount({ entryId: e.entryId, comparisonId: id() });
  pane.respond(() => Promise.resolve(result));
  await focus(option(e));
  await space(option(e));
  return pane;
}

describe("Stage key", () => {
  test("Space on a focused, selected Unstaged or Untracked entry calls the callback once with direction stage and the shown comparison ID, and starts no read", async () => {
    for (const e of [unstagedA, untracked]) {
      const comparisonId = id();
      const pane = await mount({ entryId: e.entryId, comparisonId });
      await focus(option(e));
      await space(option(e));
      expect(pane.actions).toHaveLength(1);
      expect(pane.actions[0]).toMatchObject({ direction: "stage", comparisonId });
      expect(pane.reads).toEqual([]);
      await unmounts.pop()!();
    }
  });

  test("Space on a focused, selected Staged entry calls the callback once with direction unstage", async () => {
    const comparisonId = id();
    const pane = await mount({ entryId: stagedA.entryId, comparisonId });
    await focus(option(stagedA));
    await space(option(stagedA));
    expect(pane.actions).toHaveLength(1);
    expect(pane.actions[0]).toMatchObject({ direction: "unstage", comparisonId });
    expect(pane.reads).toEqual([]);
  });

  test("Space on an unselected focused entry first selects it, and the callback runs after its comparison arrives with the new comparison ID", async () => {
    const pane = await mount({ entryId: unstagedA.entryId, comparisonId: id() });
    await focus(option(unstagedB));
    await space(option(unstagedB));
    expect(pane.reads).toEqual([unstagedB.entryId]);
    expect(pane.actions).toEqual([]);
    const comparisonId = id();
    await pane.arrive(unstagedB.entryId, comparisonId);
    expect(pane.actions).toHaveLength(1);
    expect(pane.actions[0]).toMatchObject({ direction: "stage", comparisonId });
  });

  test("a pending Space survives a reconcile read that gives the same category and path a new entryId, and runs with the new entryId and comparison ID (004 T135)", async () => {
    const pane = await mount({ entryId: unstagedA.entryId, comparisonId: id() });
    await focus(option(unstagedB));
    await space(option(unstagedB));
    expect(pane.actions).toEqual([]);
    const remapped = await pane.remap(unstagedB);
    const comparisonId = id();
    await pane.arrive(remapped.entryId, comparisonId);
    expect(pane.actions).toEqual([{ direction: "stage", comparisonId, entryId: remapped.entryId } as FileAction]);
  });

  test("a focus or selection change before the comparison arrives cancels the pending action", async () => {
    const moved = await mount({ entryId: unstagedA.entryId, comparisonId: id() });
    await focus(option(unstagedB));
    await space(option(unstagedB));
    await focus(option(untracked));
    await moved.arrive(unstagedB.entryId, id());
    expect(moved.reads).toEqual([unstagedB.entryId]);
    expect(moved.actions).toEqual([]);
    await unmounts.pop()!();

    const reselected = await mount({ entryId: unstagedA.entryId, comparisonId: id() });
    await focus(option(unstagedB));
    await space(option(unstagedB));
    await reselected.select({ entryId: unstagedA.entryId, comparisonId: id() });
    await reselected.select({ entryId: unstagedB.entryId, comparisonId: id() });
    expect(reselected.actions).toEqual([]);
  });

  test("after succeeded, a second Space on the next entry with a pending comparison starts no second read and runs the callback once after it arrives", async () => {
    const pane = await spaceWith(unstagedA, { state: "succeeded" });
    pane.respond(never);
    expect(pane.reads).toEqual([unstagedB.entryId]);
    expect(document.activeElement).toBe(option(unstagedB));
    await space(option(unstagedB));
    expect(pane.reads).toEqual([unstagedB.entryId]);
    expect(pane.actions).toHaveLength(1);
    const comparisonId = id();
    await pane.arrive(unstagedB.entryId, comparisonId);
    expect(pane.actions).toHaveLength(2);
    expect(pane.actions[1]).toMatchObject({ direction: "stage", comparisonId });
  });

  test("a selection change before that comparison arrives cancels the second Space", async () => {
    const pane = await spaceWith(unstagedA, { state: "succeeded" });
    pane.respond(never);
    await space(option(unstagedB));
    await pane.select({ entryId: untracked.entryId, comparisonId: id() });
    await pane.select({ entryId: unstagedB.entryId, comparisonId: id() });
    expect(pane.actions).toHaveLength(1);
  });

  test("while an injected file action runs, Space calls nothing and the pane reports the busy reason, and the role=status text stays unchanged", async () => {
    const pane = await mount({ entryId: unstagedA.entryId, comparisonId: id() });
    await pane.flag({ fileActionRunning: true });
    await focus(option(unstagedA));
    const before = statusTexts();
    await space(option(unstagedA));
    expect(pane.actions).toEqual([]);
    expect(pane.reads).toEqual([]);
    expect(pane.reasons.at(-1)).toBe(BUSY);
    expect(statusTexts()).toEqual(before);
    expect(pane.statuses.filter((text) => text !== null)).toEqual([]);
  });

  // tasks.md T179 (feature 004), outcome 1. Spec FR-104, SC-017. Source: the f016 T135 fail (research.md R30).
  test("T179: a Space after the focus move and before the render of the action end runs Mark resolved on the next Conflicted row", async () => {
    const second = entry("conflicted", "src/1.ts");
    const pane = await mount({ entryId: conflicted.entryId, comparisonId: id() }, [conflicted, second, ...entries]);
    // Workbench.tsx `blocked`: the action start renders busy, and its end gives a busy false render after the action resolves.
    let finish!: () => void;
    pane.respond(() => {
      pane.queueFlag({ fileActionRunning: true });
      return new Promise<FileActionResult>((done) => {
        finish = () => {
          pane.queueFlag({ fileActionRunning: false });
          done({ state: "succeeded" });
        };
      });
    });
    await focus(option(conflicted));
    await space(option(conflicted));
    expect(pane.rendered.at(-1)).toBe(true);
    const next = option(second);
    let busyAtKey: boolean | undefined;
    // `run()` moves the focus to the next row before React renders the end. The Space arrives in that window.
    next.addEventListener("focus", () => {
      busyAtKey = pane.rendered.at(-1);
      next.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
      next.dispatchEvent(new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    }, { once: true });
    await act(async () => finish());
    expect(busyAtKey).toBe(true);
    pane.respond(never);
    const comparisonId = id();
    await pane.arrive(second.entryId, comparisonId);
    expect(pane.actions).toHaveLength(2);
    expect(pane.actions[1]).toMatchObject({ direction: "resolve", entryId: second.entryId, comparisonId });
    expect(pane.reasons).not.toContain(BUSY);
    // The rendered selection is still the first row at the Space, so the Space selects the moved-to row a second time.
    expect(pane.reads).toEqual([second.entryId, second.entryId]);
  });

  test("T179: after a failed action, a Space on the same row before the render of the action end runs once after that render, with no refusal", async () => {
    const comparisonId = id();
    const pane = await mount({ entryId: conflicted.entryId, comparisonId });
    let finish!: () => void;
    let failed!: Promise<FileActionResult>;
    pane.respond(() => {
      pane.queueFlag({ fileActionRunning: true });
      failed = new Promise<FileActionResult>((done) => {
        finish = () => {
          pane.queueFlag({ fileActionRunning: false });
          done({ state: "failed" });
        };
      });
      return failed;
    });
    await focus(option(conflicted));
    await space(option(conflicted));
    expect(pane.rendered.at(-1)).toBe(true);
    // Workbench.tsx `onFileAction` decides with the props of its last render, so it refuses while that render shows busy.
    pane.respond(() => (pane.rendered.at(-1) ? Promise.resolve({ state: "refused", text: `Mark resolved is unavailable: ${BUSY}` }) : never()));
    let busyAtKey: boolean | undefined;
    await act(async () => {
      finish();
      // `run()` awaits the same promise and registered its reaction first, so it has ended when this await returns.
      await failed;
      await Promise.resolve();
      busyAtKey = pane.rendered.at(-1);
      const row = option(conflicted);
      row.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
      row.dispatchEvent(new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    });
    await act(async () => {});
    expect(busyAtKey).toBe(true);
    expect(pane.rendered.at(-1)).toBe(false);
    expect(pane.actions).toHaveLength(2);
    expect(pane.actions[1]).toMatchObject({ direction: "resolve", entryId: conflicted.entryId, comparisonId });
    expect(pane.reasons.filter((text) => text?.includes("unavailable"))).toEqual([]);
  });

  test("T179: a known comparison of the next row that renders before the end of the action waits for that end, with no refusal", async () => {
    const second = entry("conflicted", "src/1.ts");
    const pane = await mount({ entryId: conflicted.entryId, comparisonId: id() }, [conflicted, second, ...entries]);
    let finish!: () => void;
    let resolved!: Promise<FileActionResult>;
    pane.respond(() => {
      pane.queueFlag({ fileActionRunning: true });
      resolved = new Promise<FileActionResult>((done) => (finish = () => done({ state: "succeeded" })));
      return resolved;
    });
    await focus(option(conflicted));
    await space(option(conflicted));
    // Workbench.tsx `onFileAction` decides with the props of its last render, so it refuses while that render shows busy.
    pane.respond(() => (pane.rendered.at(-1) ? Promise.resolve({ state: "refused", text: `Mark resolved is unavailable: ${BUSY}` }) : never()));
    const next = option(second);
    next.addEventListener("focus", () => {
      next.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
      next.dispatchEvent(new KeyboardEvent("keyup", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    }, { once: true });
    await act(async () => {
      finish();
      await resolved;
      await Promise.resolve();
    });
    // The selection and its comparison render while the last render still shows busy.
    await pane.arrive(second.entryId, id());
    expect(pane.rendered.at(-1)).toBe(true);
    expect(pane.actions).toHaveLength(1);
    await pane.flag({ fileActionRunning: false });
    expect(pane.actions).toHaveLength(2);
    expect(pane.actions[1]).toMatchObject({ direction: "resolve", entryId: second.entryId });
    expect(pane.reasons.filter((text) => text?.includes("unavailable"))).toEqual([]);
  });

  test("the busy reason clears when the action ends", async () => {
    const pane = await mount({ entryId: unstagedA.entryId, comparisonId: id() });
    await pane.flag({ fileActionRunning: true });
    await focus(option(unstagedA));
    await space(option(unstagedA));
    expect(pane.reasons.at(-1)).toBe(BUSY);
    await pane.flag({ fileActionRunning: false });
    expect(pane.reasons.at(-1)).toBeNull();
  });

  test("after succeeded, focus and selection move to the next entry, else the previous entry, else the list heading, and the new entry requests its comparison", async () => {
    const next = await spaceWith(unstagedA, { state: "succeeded" });
    expect(next.reads).toEqual([unstagedB.entryId]);
    expect(document.activeElement).toBe(option(unstagedB));
    await unmounts.pop()!();

    // notes.txt is the last row of the Changes list, so the previous row takes focus.
    const previous = await spaceWith(untracked, { state: "succeeded" });
    expect(previous.reads).toEqual([unstagedB.entryId]);
    expect(document.activeElement).toBe(option(unstagedB));
    await unmounts.pop()!();

    const empty = await spaceWith(stagedA, { state: "succeeded" });
    expect(empty.actions[0]).toMatchObject({ direction: "unstage" });
    expect(empty.reads).toEqual([]);
    expect(heading("Staged").contains(document.activeElement)).toBe(true);
  });

  test("an injected toolbar button success moves focus and selection the same way", async () => {
    const pane = await mount({ entryId: unstagedA.entryId, comparisonId: id() });
    // The real button is in the stage bar slot. A focus outside the pane means that the user moved it, and it then stays (mark-resolved.test.tsx).
    const toolbar = [...document.querySelectorAll("button")].find((b) => b.textContent === "stage bar double")!;
    await focus(toolbar);
    expect(document.activeElement).toBe(toolbar);
    await pane.flag({ toolbarSuccess: { entryId: unstagedA.entryId } });
    expect(pane.reads).toEqual([unstagedB.entryId]);
    expect(document.activeElement).toBe(option(unstagedB));
    expect(pane.actions).toEqual([]);
  });

  test("a failed result keeps focus and selection", async () => {
    const pane = await spaceWith(unstagedA, { state: "failed" });
    expect(pane.actions).toHaveLength(1);
    expect(pane.reads).toEqual([]);
    expect(document.activeElement).toBe(option(unstagedA));
  });

  test("without a running operation, a refusal shows in the status bar and keeps focus; with a running operation, the status bar keeps the operation text", async () => {
    const idle = await spaceWith(unstagedA, { state: "refused", text: REFUSAL });
    expect(idle.statuses).toContain(REFUSAL);
    expect(idle.reads).toEqual([]);
    expect(document.activeElement).toBe(option(unstagedA));
    await unmounts.pop()!();

    const busy = await mount({ entryId: unstagedA.entryId, comparisonId: id() });
    busy.respond(() => Promise.resolve({ state: "refused", text: REFUSAL }));
    await busy.flag({ operationRunning: true });
    await focus(option(unstagedA));
    await space(option(unstagedA));
    expect(busy.actions).toHaveLength(1);
    expect(busy.statuses.filter((text) => text !== null)).toEqual([]);
    expect(document.activeElement).toBe(option(unstagedA));
  });

  test("a Conflicted entry sends direction resolve and shows the refusal", async () => {
    const pane = await spaceWith(conflicted, { state: "refused", text: REFUSAL });
    expect(pane.actions).toHaveLength(1);
    expect(pane.actions[0]).toMatchObject({ direction: "resolve" });
    expect(pane.statuses).toContain(REFUSAL);
    expect(pane.reads).toEqual([]);
    expect(document.activeElement).toBe(option(conflicted));
  });

  test("Space with Ctrl, Shift, or Alt, with repeat true, in an editable target, during composition, or with a dialog or menu open calls nothing", async () => {
    const pane = await mount({ entryId: unstagedA.entryId, comparisonId: id() });
    await focus(option(unstagedA));
    for (const init of [{ ctrlKey: true }, { shiftKey: true }, { altKey: true }, { repeat: true }, { isComposing: true }]) await space(option(unstagedA), init);
    const field = option(unstagedA).appendChild(document.createElement("input"));
    await focus(field);
    await space(field);
    field.remove();
    await focus(option(unstagedA));
    for (const open of [{ modalOpen: true }, { menuOpen: true }]) {
      await pane.flag(open);
      await space(option(unstagedA));
      await pane.flag({ modalOpen: false, menuOpen: false });
    }
    expect(pane.actions).toEqual([]);
    expect(pane.reads).toEqual([]);
    // Control: the same pane acts on a plain Space.
    await space(option(unstagedA));
    expect(pane.actions).toHaveLength(1);
  });

  test("a second Space while the callback runs calls nothing", async () => {
    const pane = await mount({ entryId: unstagedA.entryId, comparisonId: id() });
    await focus(option(unstagedA));
    await space(option(unstagedA));
    await space(option(unstagedA));
    expect(pane.actions).toHaveLength(1);
  });

  test("Enter selects and calls no callback", async () => {
    const pane = await mount({ entryId: unstagedA.entryId, comparisonId: id() });
    await focus(option(unstagedB));
    await press(option(unstagedB), "Enter");
    expect(pane.reads).toEqual([unstagedB.entryId]);
    await pane.arrive(unstagedB.entryId, id());
    expect(pane.actions).toEqual([]);
  });
});

// plan.md "Keyboard and focus", File list row: selection follows a click and each navigation key.
describe("selection follows focus", () => {
  test("a click on an entry selects it and requests its comparison", async () => {
    const pane = await mount(null);
    await act(async () => option(unstagedB).click());
    expect(pane.reads).toEqual([unstagedB.entryId]);
    expect(option(unstagedB).getAttribute("aria-selected")).toBe("true");
    expect(pane.actions).toEqual([]);
  });

  test("ArrowDown selects the next entry and requests its comparison, and so do ArrowUp, End, Home, PageDown, and PageUp", async () => {
    const pane = await mount({ entryId: unstagedA.entryId, comparisonId: id() });
    await focus(option(unstagedA));
    await press(option(unstagedA), "ArrowDown");
    expect(pane.reads).toEqual([unstagedB.entryId]);
    expect(document.activeElement).toBe(option(unstagedB));
    expect(option(unstagedB).getAttribute("aria-selected")).toBe("true");
    // The Changes list starts with unstagedA and ends with the untracked entry. The conflicted entry is in its own section (004 FR-104). Without a layout, one page is one row.
    for (const [key, to] of [["ArrowUp", unstagedA], ["End", untracked], ["Home", unstagedA], ["PageDown", unstagedB], ["PageUp", unstagedA]] as const) {
      await press(document.activeElement!, key);
      expect(document.activeElement).toBe(option(to));
      expect(pane.reads.at(-1)).toBe(to.entryId);
    }
    expect(pane.reads).toHaveLength(6);
    expect(pane.actions).toEqual([]);
  });

  test("a navigation key that keeps the selected entry starts no read", async () => {
    const pane = await mount({ entryId: conflicted.entryId, comparisonId: id() });
    await focus(option(conflicted));
    await press(option(conflicted), "Home");
    await press(option(conflicted), "ArrowUp");
    expect(pane.reads).toEqual([]);
  });

  test("a fast key sequence selects each entry, and only the last selection stays", async () => {
    const pane = await mount({ entryId: unstagedA.entryId, comparisonId: id() });
    await focus(option(unstagedA));
    for (const key of ["ArrowDown", "ArrowUp", "ArrowDown"]) await press(document.activeElement!, key);
    expect(pane.reads).toEqual([unstagedB.entryId, unstagedA.entryId, unstagedB.entryId]);
    // A late comparison of an earlier entry changes nothing.
    await pane.arrive(unstagedA.entryId, id());
    const selected = [...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')];
    expect(selected.length === 1 && selected[0] === option(unstagedB)).toBe(true);
  });
});
