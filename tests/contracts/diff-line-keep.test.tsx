// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, useLayoutEffect, useRef, type ReactNode } from "react";
import { patchRows, rowOf, type LineRow } from "../../src/frontend/changes/hunk-mapping";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { pressKey } from "./commit-fake";
import { stubLayout } from "./history-fake";
import type { Mounted } from "./history-revert-fake";
import { commitView, shownDiff } from "./revert-fake";
import { button, click, menuItem, succeeded, unmountAll, type Call } from "./sync-fake";

// tasks.md T043 (feature 016). Plan.md D4: after a change of a view option, the first changed line of the selected hunk stays in view. Else the diff shows its top.
// happy-dom has no layout, so this file gives the diff region a line model. The packaged case of T043 checks the real layout.

for (const file of ["changes/line-keeper.ts", "changes/PatchView.tsx", "changes/WordRows.tsx", "changes/ComparisonView.tsx", "history/CommitChanges.tsx"]) printOrigin(`../../src/frontend/${file}`, import.meta.dir);

// ---- The Pierre model ----

const ROW = 20;
const BOX_TOP = 100;
const BOX_HEIGHT = 200;
// A hunk action row. Pierre knows its height only after it renders the row, so `getLinePosition` leaves it out.
const ACTION = 30;
type Shown = { rows: LineRow[]; at: number; tops: number[] };
const shownOf = new WeakMap<Element, Shown>();
const boxOf = (e: Element) => e.closest<HTMLElement>(".overflow-auto")!;
/** Runs after the commit phase of a diff mount and before the first Pierre frame. */
let beforeFrame: ((box: HTMLElement) => void) | null = null;

/** Renders the rows near the viewport, as Pierre does. The rows before the window count with their estimated height. */
function paint(host: HTMLElement, patch: string) {
  const { rows } = patchRows(patch);
  const from = Math.max(0, Math.floor(boxOf(host).scrollTop / ROW) - 12);
  const to = Math.min(rows.length, from + 36);
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  root.replaceChildren();
  const shown: Shown = { rows, at: from, tops: [] };
  let top = from * ROW;
  for (let i = from; i < to; i++) {
    const row = rows[i]!;
    shown.tops.push(top);
    top += ROW + (i === 0 || rows[i - 1]!.hunk !== row.hunk ? ACTION : 0);
    const cell = document.createElement("div");
    cell.dataset.line = String(row.type === "-" ? row.old : row.new);
    cell.dataset.lineType = row.type === "-" ? "change-deletion" : row.type === "+" ? "change-addition" : "context";
    cell.dataset.at = String(i);
    root.append(cell);
  }
  shownOf.set(host, shown);
}
type Post = (node: HTMLElement, instance: unknown, phase: string) => void;
function FileDiffModel({ fileDiff, options }: { fileDiff: { cacheKey?: string }; options: { onPostRender?: Post } }) {
  void fileDiff;
  const host = useRef<HTMLDivElement>(null);
  const post = useRef<Post | undefined>(undefined);
  post.current = options.onPostRender;
  useLayoutEffect(() => {
    const node = host.current!;
    const patch = latestPatch;
    const instance = {
      getLinePosition: (line: number, side: "deletions" | "additions") => {
        const at = rowOf(patchRows(patch).rows, line, side);
        return at < 0 ? undefined : { top: at * ROW, height: ROW };
      },
    };
    const render = (phase: string) => (paint(node, patch), post.current?.(node, instance, phase));
    repaint = () => render("update");
    render("mount");
    queueMicrotask(() => beforeFrame?.(boxOf(node)));
    const frame = requestAnimationFrame(() => render("update"));
    return () => cancelAnimationFrame(frame);
  }, []);
  return <div ref={host} data-slot="file-diff" />;
}
let latestPatch = "";
let repaint: () => void = () => {};

mock.module("../../src/frontend/changes/PatchPool", () => ({ default: ({ children }: { children?: ReactNode }) => <>{children}</> }));
mock.module("@pierre/diffs/react", () => ({
  useWorkerPool: () => undefined,
  Virtualizer: ({ children, className }: { children: ReactNode; className: string }) => <div className={className}>{children}</div>,
  FileDiff: FileDiffModel,
}));
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
const H = await import("./history-revert-fake");

// ---- The layout ----

const isBox = (e: Element) => e.matches('[data-slot="diff-body"] .overflow-auto');
const wordRows = (box: Element) => [...box.querySelectorAll('[data-slot="word-row"], [data-slot="word-hunk"] > :first-child')];
const heightOf = (box: Element) => {
  const host = box.querySelector('[data-slot="file-diff"]');
  return ROW * (host === null ? wordRows(box).length : (shownOf.get(host)?.rows.length ?? 0));
};
const tops = new WeakMap<Element, number>();
/** Every scroll write of the page: the diff region, or another element. */
let writes: { diff: boolean; value: number }[] = [];
let restore: () => void = () => {};
beforeAll(() => {
  const restoreLayout = stubLayout(800);
  const proto = HTMLElement.prototype;
  const saved = (["clientHeight", "scrollTop", "getBoundingClientRect", "scrollIntoView"] as const).map((key) => [key, Object.getOwnPropertyDescriptor(proto, key)] as const);
  const [height, top] = [saved[0]![1]!, saved[1]![1]!];
  const rect = proto.getBoundingClientRect;
  Object.defineProperty(proto, "clientHeight", { configurable: true, get(this: Element) { return isBox(this) ? BOX_HEIGHT : height.get!.call(this); } });
  Object.defineProperty(proto, "scrollTop", {
    configurable: true,
    get(this: Element) { return isBox(this) ? (tops.get(this) ?? 0) : top.get!.call(this); },
    set(this: Element, value: number) {
      writes.push({ diff: isBox(this), value });
      if (isBox(this)) tops.set(this, Math.max(0, Math.min(value, heightOf(this) - BOX_HEIGHT)));
      else top.set!.call(this, value);
    },
  });
  proto.scrollIntoView = function () {
    writes.push({ diff: false, value: Number.NaN });
  };
  proto.getBoundingClientRect = function (this: HTMLElement) {
    if (isBox(this)) return new DOMRect(0, BOX_TOP, 500, BOX_HEIGHT);
    const host = (this.getRootNode() as ShadowRoot).host;
    if (host !== undefined && this.dataset.at !== undefined) {
      const { at, tops: rows } = shownOf.get(host)!;
      return new DOMRect(0, BOX_TOP + rows[Number(this.dataset.at) - at]! - boxOf(host).scrollTop, 500, ROW);
    }
    const box = this.closest('[data-slot="diff-body"] .overflow-auto');
    if (box !== null && this.dataset.slot === "file-diff") return new DOMRect(0, BOX_TOP - box.scrollTop, 500, heightOf(box));
    if (box !== null && this.dataset.slot === "word-row") return new DOMRect(0, BOX_TOP + wordRows(box).indexOf(this) * ROW - box.scrollTop, 500, ROW);
    return rect.call(this);
  };
  restore = () => {
    for (const [key, descriptor] of saved) if (descriptor === undefined) delete (proto as unknown as Record<string, unknown>)[key]; else Object.defineProperty(proto, key, descriptor);
    restoreLayout();
  };
});
afterAll(() => restore());
const mounts: Mounted[] = [];
beforeEach(() => void (beforeFrame = null));
afterEach(async () => {
  for (const m of mounts.splice(0)) await m.unmount();
  await unmountAll();
  localStorage.clear();
});

// ---- The file: 400 lines and five changes ----

type View = { whitespace: string; context: number; words: boolean } | undefined;
type Row = { type: " " | "-" | "+"; old: number; next: number; text: string };
/** Old line numbers of the changes. The change at 50 adds a line, so the new numbers then differ. The change at 250 is whitespace only. */
function fileRows(whitespace: boolean, extra = 0): Row[] {
  const out: Row[] = [];
  let next = 1;
  for (let i = 0; i < extra; i++) out.push({ type: "+", old: 0, next: next++, text: `outside ${i}` });
  for (let old = 1; old <= 400; old++) {
    const changed = old === 10 || old === 150 || old === 350 || (old === 250 && whitespace);
    if (!changed) out.push({ type: " ", old, next: next++, text: `line ${old}` });
    else out.push({ type: "-", old, next, text: `line ${old}` }, { type: "+", old, next: next++, text: `LINE ${old}` });
    if (old === 50) out.push({ type: "+", old, next: next++, text: "added" });
  }
  return out;
}
function hunksOf(view: View, extra = 0): Row[][] {
  const rows = fileRows(view?.whitespace !== "ignore-all", extra);
  const context = view?.context ?? 3;
  const keep = new Uint8Array(rows.length);
  rows.forEach((r, i) => r.type !== " " && keep.fill(1, Math.max(0, i - context), i + context + 1));
  const out: Row[][] = [];
  rows.forEach((r, i) => keep[i] === 1 && (i > 0 && keep[i - 1] === 1 ? out.at(-1)!.push(r) : out.push([r])));
  return out;
}
const rangeOf = (rows: Row[]) => {
  const [olds, news] = [rows.filter((r) => r.type !== "+"), rows.filter((r) => r.type !== "-")];
  return { oldStart: olds[0]?.old ?? 0, oldCount: olds.length, newStart: news[0]?.next ?? 0, newCount: news.length };
};
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
/** The service answer for a view: the patch, the hunks, and the word rows. */
function answerOf(view: View, path: string, extra = 0) {
  const list = hunksOf(view, extra);
  const text = [`diff --git a/${path} b/${path}`, "index 1..2 100644", `--- a/${path}`, `+++ b/${path}`];
  for (const rows of list) {
    const r = rangeOf(rows);
    text.push(`@@ -${r.oldStart},${r.oldCount} +${r.newStart},${r.newCount} @@`, ...rows.map((row) => row.type + row.text));
  }
  const words = list.map((rows) => ({ ...rangeOf(rows), rows: rows.filter((r) => r.type !== "-").map((r) => [{ kind: r.type === "+" ? "added" : "same", text: r.text }]) }));
  if (view?.words !== true) latestPatch = `${text.join("\n")}\n`;
  return {
    ...(view === undefined ? {} : { view }),
    ...(view?.words === true ? { words, patch: b64("@@ words @@\n") } : { patch: b64(latestPatch) }),
    hunks: list.map((rows, ordinal) => ({ hunkId: crypto.randomUUID(), ordinal, ...rangeOf(rows), digest: new Bun.CryptoHasher("sha256").update(rows.map((r) => r.type + r.text).join("\n")).digest("hex") })),
  };
}

// ---- The two surfaces ----

const wait = () => act(async () => new Promise((r) => setTimeout(r, 60)));
type Surface = { scope(): HTMLElement; done(): Promise<void>; hold(): void; pending(): Call | { args: unknown[] }; answer(call: { args: unknown[] }): Promise<void> };
async function commitSurface(): Promise<Surface> {
  const first = answerOf(undefined, "login.ts");
  const { double, world } = await shownDiff(workbench, { patch: Buffer.from(first.patch, "base64").toString(), hunks: first.hunks });
  let n = 0;
  const reply = (args: unknown[]) => {
    const payload = args[1] as { snapshotId: string; entryId: string; view?: View };
    return succeeded({ comparisonId: fixtureId(0x4300 + n++), snapshotId: payload.snapshotId, entryId: payload.entryId, scope: "index-to-worktree", completeness: { state: "complete" }, support: "supported", fileAction: "stage", remedy: null, fileChange: "modified", ...answerOf(payload.view, "login.ts") });
  };
  world.answers.readComparison = reply;
  await wait();
  return {
    scope: commitView,
    done: wait,
    hold: () => void (world.answers.readComparison = undefined),
    pending: () => double.pending("readComparison")!,
    answer: async (call) => (await act(async () => (call as Call).resolve(reply(call.args))), wait()),
  };
}
async function historySurface(): Promise<Surface> {
  const m = await H.mountHistory({ fileFields: (_, payload) => answerOf(payload.view as View, "src/a.txt") });
  mounts.push(m);
  await wait();
  return {
    scope: H.historyDiff,
    done: async () => (await m.serve(), wait()),
    hold: () => {},
    pending: () => m.pending("readCommitFile")!,
    answer: async (call) => {
      const payload = call.args[1] as { changesId: string; fileId: number; view?: View };
      await m.answer(call as never, succeeded({ changesId: payload.changesId, fileId: payload.fileId, patchId: H.PATCH_ID, facts: {}, binary: false, completeness: { state: "complete" }, ...answerOf(payload.view, "src/a.txt") }));
      await wait();
    },
  };
}

const box = (s: Surface) => s.scope().querySelector<HTMLElement>('[data-slot="diff-body"] .overflow-auto')!;
const item = (s: Surface, name: string) => [...s.scope().querySelectorAll<HTMLElement>("[data-toolbar-item]")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").startsWith(name))!;
/** The distance of a row from the top edge of the region, or null when the region does not hold it. */
function topOf(s: Surface, text: string): number | null {
  const region = box(s);
  const host = region.querySelector('[data-slot="file-diff"]');
  const wanted = text.slice(1);
  const row =
    host === null
      ? wordRows(region).find((r) => r.textContent!.endsWith(wanted.replace("line", "LINE")))
      : [...host.shadowRoot!.querySelectorAll<HTMLElement>("[data-at]")].find((e) => (e.dataset.lineType === "change-deletion") === (text[0] === "-") && e.dataset.line === String(lineOf(text)));
  if (row === undefined) return null;
  const top = row.getBoundingClientRect().top - BOX_TOP;
  return top > -ROW && top < BOX_HEIGHT ? top : null;
}
/** `-line 150` is the old line 150, and `+added` is the new line 51. */
const lineOf = (text: string) => (text === "+added" ? 51 : Number(text.split(" ")[1]));
async function select(s: Surface, hunk: number) {
  for (let i = 0; i <= hunk; i++) await click(button("Next hunk", s.scope()));
  await wait();
}
async function scroll(s: Surface, top: number) {
  await act(async () => {
    box(s).scrollTop = top;
    repaint();
  });
}
/** Scrolls until the row stands `at` pixels below the top edge. */
async function bring(s: Surface, text: string, at: number) {
  const { rows } = patchRows(latestPatch);
  await scroll(s, rowOf(rows, lineOf(text), text[0] === "-" ? "deletions" : "additions") * ROW - at);
  await scroll(s, box(s).scrollTop + topOf(s, text)! - at);
  expect(topOf(s, text)).toBe(at);
}
const OPTIONS: Record<string, (s: Surface) => Promise<void>> = {
  "More context lines": (s) => click(item(s, "More context lines")),
  "Fewer context lines": (s) => click(item(s, "Fewer context lines")),
  "Show entire file": (s) => click(item(s, "Show entire file")),
  "Ignore all whitespace": async (s) => {
    await click(item(s, "Whitespace"));
    await click(menuItem("Ignore all whitespace"));
    await pressKey(document.activeElement!, "Escape");
  },
  "Word diff": (s) => click(item(s, "Word diff")),
};

for (const [name, open] of [["Commit view", commitSurface], ["History", historySurface]] as const)
  describe(`${name}: the scroll position after a view option change (016 plan D4)`, () => {
    // Hunk 2 (index) starts its change with the removed line 150.
    for (const [option, change] of Object.entries(OPTIONS))
      test(`${option}: the first changed line of the selected hunk keeps its place`, async () => {
        const s = await open();
        await select(s, 2);
        await bring(s, "-line 150", 60);
        writes = [];
        await change(s);
        await s.done();
        expect(topOf(s, "-line 150")).toBe(60);
        // No write goes to the top, to the file list, or to the window.
        expect(writes.filter((w) => !w.diff || w.value <= 0)).toEqual([]);
        expect(writes.length).toBeGreaterThan(0);
      });

    test("a hunk that starts with an added line goes by the new line number", async () => {
      const s = await open();
      await select(s, 1);
      await bring(s, "+added", 80);
      await OPTIONS["Show entire file"]!(s);
      await s.done();
      expect(topOf(s, "+added")).toBe(80);
    });

    test("a selected hunk out of view: its first changed line goes to the top edge", async () => {
      const s = await open();
      await select(s, 2);
      await scroll(s, 0);
      expect(topOf(s, "-line 150")).toBeNull();
      await OPTIONS["Show entire file"]!(s);
      await s.done();
      expect(topOf(s, "-line 150")).toBe(0);
    });

    test("two changes: the line keeps its place without a hunk selection", async () => {
      const s = await open();
      await select(s, 2);
      await bring(s, "-line 150", 60);
      for (let i = 0; i < 2; i++) {
        await OPTIONS["More context lines"]!(s);
        await s.done();
      }
      expect(topOf(s, "-line 150")).toBe(60);
      await OPTIONS["Word diff"]!(s);
      await s.done();
      expect(topOf(s, "-line 150")).toBe(60);
      await OPTIONS["Word diff"]!(s);
      await s.done();
      expect(topOf(s, "-line 150")).toBe(60);
    });

    test("no selected hunk: the diff shows its top", async () => {
      const s = await open();
      await scroll(s, 300);
      await OPTIONS["More context lines"]!(s);
      await s.done();
      expect(box(s).scrollTop).toBe(0);
    });

    test("the user scrolled the kept line away: the next change shows the top", async () => {
      const s = await open();
      await select(s, 2);
      await bring(s, "-line 150", 60);
      await OPTIONS["Show entire file"]!(s);
      await s.done();
      await scroll(s, 6000);
      await OPTIONS["Show entire file"]!(s);
      await s.done();
      expect(box(s).scrollTop).toBe(0);
    });

    test("the hunk goes away: the diff shows its top", async () => {
      const s = await open();
      await select(s, 3);
      await bring(s, "-line 250", 60);
      await OPTIONS["Ignore all whitespace"]!(s);
      await s.done();
      expect(box(s).scrollTop).toBe(0);
    });

    test("the user scrolls before the diff stands: the diff does not move again", async () => {
      const s = await open();
      await select(s, 2);
      await bring(s, "-line 150", 60);
      beforeFrame = (region) => void (region.scrollTop = 40);
      await OPTIONS["Show entire file"]!(s);
      await s.done();
      expect(box(s).scrollTop).toBe(40);
    });

    test("a result that arrives after a newer change moves nothing", async () => {
      const s = await open();
      await select(s, 2);
      await bring(s, "-line 150", 60);
      s.hold();
      await OPTIONS["Show entire file"]!(s);
      const older = s.pending();
      await OPTIONS["Fewer context lines"]!(s);
      const newer = s.pending();
      expect(newer).not.toBe(older);
      await s.answer(newer);
      expect(topOf(s, "-line 150")).toBe(60);
      await scroll(s, 100);
      writes = [];
      await s.answer(older);
      expect(writes).toEqual([]);
      expect(box(s).scrollTop).toBe(100);
    });
  });

describe("the Commit view diff without an option change (016 plan D4)", () => {
  type Props = { path: string; whitespace?: string; extra?: number; selected?: boolean; pending?: boolean };
  async function mount() {
    const { ComparisonView } = await import("../../src/frontend/changes/ComparisonView");
    const { DiffViewContext } = await import("../../src/frontend/changes/DiffToolbar");
    const { DEFAULT_PREFERENCES } = await import("../../src/frontend/state/preferences");
    const { createRoot } = await import("react-dom/client");
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const views = new Map<string, { value: typeof DEFAULT_PREFERENCES.diffView; set(): void }>();
    const show = async ({ path, whitespace = "all", extra = 0, selected = false, pending = false }: Props) => {
      if (!views.has(whitespace)) views.set(whitespace, { value: { ...DEFAULT_PREFERENCES.diffView, whitespace: whitespace as "all" }, set: () => {} });
      const answer = answerOf(whitespace === "all" ? undefined : { whitespace, context: 3, words: false }, path, extra);
      const entry = { entryId: path, category: "unstaged", path, pathBytes: b64(path), xy: ".M" };
      const response = pending ? null : succeeded({ comparisonId: "c", entryId: path, scope: "index-to-worktree", completeness: { state: "complete" }, support: "supported", fileAction: "stage", remedy: null, fileChange: "modified", ...answer });
      await act(async () =>
        root.render(
          <DiffViewContext value={views.get(whitespace)!}>
            <ComparisonView entry={entry as never} response={response as never} selectedHunk={selected ? answer.hunks[extra === 0 ? 2 : 3]!.hunkId : null} onRefresh={() => {}} />
          </DiffViewContext>,
        ),
      );
      await wait();
    };
    const surface = { scope: () => host } as unknown as Surface;
    return { show, surface, end: async () => (await act(async () => root.unmount()), host.remove()) };
  }

  test("an external change of the file shows the top, also after an option change", async () => {
    const { show, surface, end } = await mount();
    await show({ path: "a.txt", selected: true });
    await bring(surface, "-line 150", 60);
    await show({ path: "a.txt", extra: 2 });
    expect(box(surface).scrollTop).toBe(0);
    await show({ path: "a.txt", extra: 2, selected: true });
    await bring(surface, "-line 150", 60);
    await show({ path: "a.txt", whitespace: "eol", pending: true });
    await show({ path: "a.txt", whitespace: "eol", extra: 2 });
    expect(topOf(surface, "-line 150")).toBe(60);
    await show({ path: "a.txt", whitespace: "eol", extra: 4 });
    expect(box(surface).scrollTop).toBe(0);
    await end();
  });

  test("another file with the same line shows its top, and so does the return to the first file", async () => {
    const { show, surface, end } = await mount();
    await show({ path: "a.txt", selected: true });
    await bring(surface, "-line 150", 60);
    await show({ path: "a.txt", whitespace: "eol", pending: true });
    await show({ path: "b.txt", whitespace: "eol", pending: true });
    await show({ path: "b.txt", whitespace: "eol" });
    expect(box(surface).scrollTop).toBe(0);
    // The second file never shows a diff here.
    await show({ path: "a.txt", whitespace: "eol", selected: true });
    await bring(surface, "-line 150", 60);
    await show({ path: "a.txt", whitespace: "change", pending: true });
    await show({ path: "b.txt", whitespace: "change", pending: true });
    await show({ path: "a.txt", whitespace: "change" });
    expect(box(surface).scrollTop).toBe(0);
    await end();
  });
});
