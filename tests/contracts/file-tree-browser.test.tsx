// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 014 T028: TreeBrowser and TreeFileView with a fake bridge (spec FR-023 to FR-029, FR-034, plan.md D5 and D9, data-model §5 and §8).

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { ReadBlameResult, ReadTreeFileResult, ReadTreeResult } from "../../src/contracts/envelope";
import type { ChangeEntry } from "../../src/contracts/envelope";
import type { BridgeResponse, OnProgress } from "../../src/frontend/bridge";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { contractChecked, fixtureId } from "./bridge-contract";
import { stubLayout, TARGET } from "./history-fake";
import { expectTextRows, rowsOf } from "./text-heights";

printOrigin("../../src/frontend/history/TreeBrowser.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/TreeFileView.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/commit-tree.ts", import.meta.dir);
printOrigin("../../src/frontend/history/file-menu.ts", import.meta.dir);
printOrigin("../../src/frontend/changes/file-tree.ts", import.meta.dir);
registerDom();

const { createRoot } = await import("react-dom/client");
const { TreeBrowser, treeRows } = await import("../../src/frontend/history/TreeBrowser");
const { TreeFileView } = await import("../../src/frontend/history/TreeFileView");
const { createCommitTree } = await import("../../src/frontend/state/commit-tree");
const { createInspection } = await import("../../src/frontend/state/history-view");
const { utf8Path } = await import("../../src/frontend/history/file-menu");
const { changesRows } = await import("../../src/frontend/changes/file-tree");

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});
let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());

const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
const text = (element: Element | null) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
const key = async (element: Element, k: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  await act(async () => void element.dispatchEvent(event));
  return event;
};
const click = (element: Element) => act(async () => (element as HTMLElement).click());

// ---- Fixtures: every result passes its contract schema ----

const VIEW = fixtureId(0x1001);
const C1 = "c".repeat(40);
const TREE = fixtureId(0x4001);
const ROOT = fixtureId(0x5001);
const SRC = fixtureId(0x5002);
const DOCS = fixtureId(0x5003);
const GEN = fixtureId(0x5004);
const b64 = (s: string | readonly number[]) => Buffer.from(typeof s === "string" ? Buffer.from(s, "utf8") : Uint8Array.from(s)).toString("base64");
type Kind = "folder" | "file" | "executable" | "link" | "submodule";
type Spec = [record: number, kind: Kind, name: string | readonly number[]];
const folder = (folderId: string, path: string | readonly number[], entries: Spec[], limited = false) => ({
  folderId,
  pathBytes: b64(path),
  entries: limited ? [] : entries.map(([record, kind, name]) => ({ record, kind, nameBytes: b64(name) })),
  completeness: limited ? { state: "limited", code: "OUTPUT_LIMIT", reason: "STATUS_LISTING_RECORDS", shown: 0 } : { state: "complete" },
});
// The service order: folders and submodules first, then `compareNames`. Each `record` differs from the array position.
const ROOT_ENTRIES: Spec[] = [
  [2, "folder", "docs"],
  [0, "folder", "src"],
  [5, "submodule", "vendor"],
  [4, "executable", "build.sh"],
  [3, "link", "CHANGELOG.md"],
  [1, "file", "README.md"],
];
const SRC_ENTRIES: Spec[] = [
  [1, "folder", "generated"],
  [2, "file", "app.ts"],
  [0, "file", "config.ts"],
];
const rootFolder = () => folder(ROOT, "", ROOT_ENTRIES);
const srcFolder = () => folder(SRC, "src", SRC_ENTRIES);
function treeOf(folders: unknown[], revealed?: unknown) {
  const value = { treeId: TREE, oid: C1, folders, ...(revealed === undefined ? {} : { revealed }) };
  expect(ReadTreeResult.safeParse(value).success).toBe(true);
  return value;
}
const fileOf = (path: string, kind: Kind, rest: Record<string, unknown>) => {
  const value = { commit: C1, pathBytes: b64(path), kind, ...rest };
  expect(ReadTreeFileResult.safeParse(value).success).toBe(true);
  return value;
};
const ok = (result: unknown, state: "succeeded" | "limited" = "succeeded"): BridgeResponse => ({ requestId: crypto.randomUUID(), state, ...(state === "limited" ? { code: "OUTPUT_LIMIT" } : {}), result }) as BridgeResponse;
const failed = (code: string, result?: unknown, state = "failed"): BridgeResponse => ({ requestId: crypto.randomUUID(), state, code, ...(result === undefined ? {} : { result }) }) as BridgeResponse;

type Call = { operation: string; payload: Record<string, unknown> };
type Responder = (call: Call) => BridgeResponse | null;
function fake(respond: Responder) {
  const calls: Call[] = [];
  let n = 0;
  const send = (operation: string) => (_target: unknown, payload: Record<string, unknown>, onProgress?: OnProgress) => {
    const call = { operation, payload };
    calls.push(call);
    const operationId = fixtureId(0x3000 + ++n);
    queueMicrotask(() => onProgress?.({ requestId: "r", operationId, state: "accepted", counters: {} } as never));
    const response = respond(call);
    return response === null ? new Promise<BridgeResponse>(() => {}) : new Promise<BridgeResponse>((resolve) => setTimeout(() => resolve(response), 0));
  };
  const bridge = contractChecked({
    readTree: send("readTree"),
    readTreeFile: send("readTreeFile"),
    readBlame: send("readBlame"),
    readCommitChanges: send("readCommitChanges"),
    readCommitFile: send("readCommitFile"),
    readCompareChanges: send("readCompareChanges"),
    cancel: () => Promise.resolve({ requestId: null, state: "succeeded" } as BridgeResponse),
  });
  return { bridge, calls, reads: (operation: string) => calls.filter((c) => c.operation === operation) };
}

async function mount(respond: Responder) {
  const f = fake(respond);
  const tree = createCommitTree(f.bridge, TARGET);
  const inspection = createInspection(f.bridge, TARGET);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const node: ReactNode = (
    <>
      <TreeBrowser tree={tree} />
      <TreeFileView tree={tree} inspection={inspection} />
    </>
  );
  await act(async () => root.render(node));
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return { ...f, tree, inspection, host };
}
const items = (host: Element) => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')];
const labels = (host: Element) => items(host).map((e) => e.getAttribute("aria-label") ?? text(e));
const item = (host: Element, label: string) => items(host).find((e) => (e.getAttribute("aria-label") ?? text(e)) === label)!;
const stops = (host: Element) => items(host).filter((e) => e.tabIndex === 0);
// The root listing for `readTree {viewId, oid}`, the src listing for its folder read, and text content for every file.
const standard: Responder = ({ operation, payload }) => {
  if (operation === "readTree" && "viewId" in payload) return ok(treeOf([rootFolder()]));
  if (operation === "readTree" && payload.record === 0 && payload.folderId === ROOT) return ok(treeOf([srcFolder()]));
  if (operation === "readTree" && payload.record === 2 && payload.folderId === ROOT) return ok(treeOf([folder(DOCS, "docs", [[0, "file", "guide.md"]])]));
  if (operation === "readTreeFile") return ok(fileOf("x", "file", { content: b64("one\ntwo\n"), lines: 2 }));
  return null;
};
const opened = async (respond: Responder = standard, reveal?: string | number[] | null) => {
  const m = await mount(respond);
  await act(async () => void m.tree.open(VIEW, C1, reveal === undefined || reveal === null ? null : Buffer.from(typeof reveal === "string" ? Buffer.from(reveal) : Uint8Array.from(reveal)), { focus: true }));
  await settle();
  return m;
};

describe("tree order, focus, and keys (spec FR-023, FR-028)", () => {
  test("the rows keep the service order: folders and submodules first, then files; each entry shows its kind and no size", async () => {
    const { host } = await opened();
    expect(labels(host)).toEqual(["docs", "src", "vendor, submodule", "build.sh, executable file", "CHANGELOG.md, link", "README.md"]);
    expect([...item(host, "build.sh, executable file").querySelectorAll("span")].map(text).filter(Boolean)).toEqual(["build.sh", "executable file"]);
    for (const row of items(host)) expect(text(row)).not.toMatch(/\d+\s*(B|KiB|MiB|bytes)\b/);
  });

  test("one Tab stop with roving focus; arrows, Home, End, Right expands, Left collapses", async () => {
    const { host, reads } = await opened();
    expect(stops(host).length).toBe(1);
    const first = stops(host)[0]!;
    act(() => first.focus());
    await key(first, "ArrowDown");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("src");
    expect(stops(host).length).toBe(1);
    await key(document.activeElement!, "ArrowRight");
    await settle();
    expect(item(host, "src").getAttribute("aria-expanded")).toBe("true");
    expect(labels(host).slice(0, 5)).toEqual(["docs", "src", "generated", "app.ts", "config.ts"]);
    await key(document.activeElement!, "ArrowRight");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("generated");
    await key(document.activeElement!, "ArrowLeft");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("src");
    await key(document.activeElement!, "ArrowLeft");
    expect(item(host, "src").getAttribute("aria-expanded")).toBe("false");
    await key(document.activeElement!, "End");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("README.md");
    await key(document.activeElement!, "Home");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("docs");
    expect(stops(host).length).toBe(1);
    expect(reads("readTree").length).toBe(2);
  });

  test("018 FR-017: the rows follow the font and the text size", async () => {
    const { host } = await opened();
    await expectTextRows(26, items(host).length, () => rowsOf(host.querySelector('[role="tree"]')!, '[role="treeitem"]'));
  });

  test("lazy expansion: one readTree per folder, with the folder record; a second expansion sends none", async () => {
    const { host, reads } = await opened();
    expect(reads("readTree").map((c) => c.payload)).toEqual([{ viewId: VIEW, oid: C1 }]);
    await click(item(host, "src"));
    await settle();
    await click(item(host, "src"));
    await click(item(host, "src"));
    await settle();
    await click(item(host, "docs"));
    await settle();
    expect(reads("readTree").slice(1).map((c) => c.payload)).toEqual([
      { treeId: TREE, folderId: ROOT, record: 0 },
      { treeId: TREE, folderId: ROOT, record: 2 },
    ]);
    expect(labels(host)).toContain("guide.md");
  });

  test("a limited folder shows the Tree limit text and no entries", async () => {
    const { host } = await opened((call) => (call.operation === "readTree" && "treeId" in call.payload ? ok(treeOf([folder(SRC, "src", [], true)]), "limited") : standard(call)));
    await click(item(host, "src"));
    await settle();
    expect(labels(host).slice(0, 3)).toEqual(["docs", "src", "This folder is too large for Arbareto to show."]);
  });
});

describe("the reveal (data-model §5, plan.md D5)", () => {
  test("revealed entry: expands each folder, selects, scrolls to, and focuses the file", async () => {
    const { host, reads } = await opened((call) => (call.operation === "readTree" && "viewId" in call.payload ? ok(treeOf([rootFolder(), srcFolder()], { folderId: SRC, record: 2 })) : standard(call)), "src/app.ts");
    expect(reads("readTree")[0]!.payload).toEqual({ viewId: VIEW, oid: C1, reveal: "src/app.ts" });
    expect(item(host, "src").getAttribute("aria-expanded")).toBe("true");
    expect(item(host, "app.ts").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(item(host, "app.ts"));
    expect(stops(host)).toEqual([item(host, "app.ts")]);
    expect(reads("readTreeFile").map((c) => c.payload)).toEqual([{ treeId: TREE, folderId: SRC, record: 2 }]);
  });

  test("revealed limited below the root: expands the folders above, selects and focuses that folder, shows Reveal stopped, sends no further read", async () => {
    const respond: Responder = (call) =>
      call.operation === "readTree" && "viewId" in call.payload ? ok(treeOf([rootFolder(), srcFolder(), folder(GEN, "src/generated", [], true)], { state: "limited", folderId: GEN }), "limited") : standard(call);
    const { host, calls } = await opened(respond, "src/generated/api/client.ts");
    expect(text(host)).toContain("src/generated/api/client.ts is in a folder that is too large for Arbareto to show.");
    expect(item(host, "src").getAttribute("aria-expanded")).toBe("true");
    expect(item(host, "generated").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(item(host, "generated"));
    expect(labels(host)).toContain("This folder is too large for Arbareto to show.");
    expect(calls.length).toBe(1);
  });

  test("revealed limited at the root: the Tree limit text, the focus in the tree, no further read", async () => {
    const respond: Responder = (call) => (call.operation === "readTree" ? ok(treeOf([folder(ROOT, "", [], true)], { state: "limited", folderId: ROOT }), "limited") : null);
    const { host, calls } = await opened(respond, "src/app.ts");
    expect(labels(host)).toEqual(["This folder is too large for Arbareto to show."]);
    expect(host.querySelector('[role="tree"]')!.contains(document.activeElement)).toBe(true);
    expect(calls.length).toBe(1);
  });

  test("absent: the root and the Path missing text", async () => {
    const { host } = await opened((call) => (call.operation === "readTree" ? ok(treeOf([rootFolder()], "absent")) : null), "src/gone.ts");
    expect(labels(host)[0]).toBe("docs");
    expect(text(host)).toContain("src/gone.ts is not in this commit.");
  });

  test("the reveal-depth refusal loads the root with no reveal and shows the Reveal limit text", async () => {
    const deep = [...Array(65).fill("d"), "deep.txt"].join("/");
    const { host, reads } = await opened((call) => (call.operation === "readTree" && call.payload.reveal !== undefined ? failed("OUTPUT_LIMIT", { reason: "FILE_TREE_REVEAL_DEPTH" }) : standard(call)), deep);
    expect(reads("readTree").map((c) => c.payload)).toEqual([
      { viewId: VIEW, oid: C1, reveal: deep },
      { viewId: VIEW, oid: C1 },
    ]);
    expect(labels(host)[0]).toBe("docs");
    expect(text(host)).toContain(`${deep} has more than 64 folder levels. Arbareto cannot reveal it.`);
  });

  test("a path that is not valid UTF-8, and a path above 4,096 bytes: readTree with no reveal, the root, and the Path missing text", async () => {
    for (const path of [[0x73, 0x72, 0x63, 0x2f, 0x66, 0xff, 0x2e, 0x74], "a/".repeat(2048) + "b"] as const) {
      const { host, reads } = await opened(standard, typeof path === "string" ? path : [...path]);
      expect(reads("readTree").map((c) => c.payload)).toEqual([{ viewId: VIEW, oid: C1 }]);
      expect(labels(host)[0]).toBe("docs");
      expect(text(host)).toContain(" is not in this commit.");
      expect(text(host)).toContain(typeof path === "string" ? `${path} is not in this commit.` : "src/f�.t is not in this commit.");
      for (const unmount of unmounts.splice(0)) await unmount();
    }
  });

  test("INVALID_REQUEST from readTree with a reveal shows the tree failure state and sends no further read", async () => {
    const { host, calls } = await opened((call) => (call.operation === "readTree" ? failed("INVALID_REQUEST", undefined, "rejected") : null), "src/app.ts");
    expect(text(host)).toContain("Arbareto cannot read the changed files: INVALID_REQUEST.");
    expect(items(host).length).toBe(0);
    expect(calls.length).toBe(1);
  });
});

// Tasks.md T064 C3 and C4: names decode only for shown rows and the selection; row keys build on demand.
// Tasks.md T076: a leading U+FEFF is a part of the name (`contracts/ignore-line.ts` has the same rule).
describe("a name with a leading byte order mark (T076)", () => {
  const BOM = "\uFEFFbom";
  const root = () => folder(ROOT, "", [[0, "file", BOM], [1, "file", "bom"]]);

  test("the row keeps the mark, so the two names differ", async () => {
    const { host } = await opened((call) => (call.operation === "readTree" ? ok(treeOf([root()])) : standard(call)));
    expect(items(host).map((row) => row.getAttribute("aria-label"))).toEqual([BOM, "bom"]);
  });

  test("the reveal names the file with the mark", async () => {
    const { reads } = await opened((call) => (call.operation === "readTree" ? ok(treeOf([root()], { folderId: ROOT, record: 0 })) : standard(call)), BOM);
    expect(reads("readTree")[0]!.payload).toEqual({ viewId: VIEW, oid: C1, reveal: BOM });
  });

  test("the strict path of the file menu and the Commit view folder rows keep the mark", () => {
    expect(utf8Path(b64(BOM))).toBe(BOM);
    const changed = { entryId: fixtureId(0x76), category: "unstaged", path: `${BOM}/a.txt`, pathBytes: b64(`${BOM}/a.txt`), xy: ".M" } as unknown as ChangeEntry;
    expect(changesRows([changed], "tree", new Set(), true)[0]).toMatchObject({ kind: "folder", name: BOM, path: BOM });
  });
});

describe("names and keys on demand (plan.md C3, C4)", () => {
  // The virtual rows need a sized scroller: the File tree gets 10 rows of 26 px. Other elements keep `stubLayout`.
  const HEIGHT = 260;
  let restoreTree = () => {};
  beforeAll(() => {
    const proto = HTMLElement.prototype;
    const saved = (["clientHeight", "offsetHeight", "scrollHeight", "scrollTop"] as const).map((k) => [k, Object.getOwnPropertyDescriptor(proto, k)!] as const);
    const tops = new WeakMap<Element, number>();
    const content = (e: Element) => parseFloat(e.querySelector<HTMLElement>('[role="presentation"]')?.style.height ?? "") || 0;
    const own = { clientHeight: () => HEIGHT, offsetHeight: () => HEIGHT, scrollHeight: content, scrollTop: (e: Element) => tops.get(e) ?? 0 };
    for (const [k, d] of saved)
      Object.defineProperty(proto, k, {
        configurable: true,
        get(this: Element) {
          return this.getAttribute("role") === "tree" ? own[k](this) : d.get!.call(this);
        },
        set(this: Element, v: number) {
          if (this.getAttribute("role") === "tree") tops.set(this, Math.max(0, Math.min(v, content(this) - HEIGHT)));
          else d.set?.call(this, v);
        },
      });
    restoreTree = () => {
      for (const [k, d] of saved) Object.defineProperty(proto, k, d);
    };
  });
  afterAll(() => restoreTree());

  // One lossy UTF-8 decode of the name bytes. It keeps a leading U+FEFF (T076).
  const eager = (bytes: readonly number[]) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(Uint8Array.from(bytes));
  const NAMES: [record: number, bytes: number[]][] = [
    [0, [...Buffer.from("plain.txt")]],
    [1, [0x66, 0xff, 0x2e, 0x74]],
    [2, [0xef, 0xbb, 0xbf, 0x62, 0x6f, 0x6d]],
    [3, [0xed, 0xa0, 0x80, 0x7a]],
  ];

  test("the shown name and the selection equal the eager decode; a non-UTF-8 name and a BOM name keep their bytes", async () => {
    const respond: Responder = (call) => (call.operation === "readTree" ? ok(treeOf([folder(ROOT, "", NAMES.map(([record, bytes]) => [record, "file", bytes]))])) : call.operation === "readTreeFile" ? ok(fileOf("x", "file", { content: b64("x\n"), lines: 1 })) : null);
    const { host, tree, reads } = await opened(respond);
    expect(labels(host)).toEqual(NAMES.map(([, bytes]) => eager(bytes)));
    expect(labels(host)).toEqual(["plain.txt", "f�.t", "\uFEFFbom", "���z"]);
    // C3: the state keeps the wire entry only, with no decoded name.
    expect(tree.getState().folders.get(ROOT)!.entries.map((e) => Object.keys(e).sort().join())).toEqual(NAMES.map(() => "kind,nameBytes,record"));
    for (const [record, bytes] of NAMES) {
      await click(items(host)[record]!);
      await settle();
      const selection = tree.getState().selection!;
      expect({ record: selection.record, display: selection.display, pathBytes: [...selection.pathBytes] }).toEqual({ record, display: eager(bytes), pathBytes: bytes });
      expect(reads("readTreeFile").at(-1)!.payload).toEqual({ treeId: TREE, folderId: ROOT, record });
    }
  });

  // 100,000 entries, as the B6 root. The position differs from the record. Every assert reads primitives only.
  const BIG = 100_000;
  const bigName = (i: number) => `f${String(i).padStart(6, "0")}`;
  const bigRecord = (i: number) => BIG - 1 - i;
  const bigRoot = () => ({ folderId: ROOT, pathBytes: "", entries: Array.from({ length: BIG }, (_, i) => ({ record: bigRecord(i), kind: "file", nameBytes: b64(bigName(i)) })), completeness: { state: "complete" } });
  const bigTree = (revealed?: unknown) => ({ treeId: TREE, oid: C1, folders: [bigRoot()], ...(revealed === undefined ? {} : { revealed }) });
  const bigRespond =
    (revealed?: unknown): Responder =>
    (call) =>
      call.operation === "readTree" ? ok(bigTree(revealed)) : call.operation === "readTreeFile" ? ok(fileOf("x", "file", { content: b64("x\n"), lines: 1 })) : null;
  const active = () => document.activeElement?.getAttribute("aria-label") ?? null;
  const lastFileRecord = (reads: (operation: string) => Call[]) => reads("readTreeFile").at(-1)?.payload.record;

  test("Home, End, PageDown, and PageUp over a folder of 100,000 entries move the focus and the selection", async () => {
    expect(ReadTreeResult.safeParse(bigTree()).success).toBe(true);
    const { host, tree, reads } = await opened(bigRespond());
    // C4: an entry row holds no key string.
    const rows = treeRows(tree.getState());
    expect({ rows: rows.length, keyed: rows.filter((r) => "key" in r).length }).toEqual({ rows: BIG, keyed: 0 });
    expect(stops(host).length).toBe(1);
    act(() => stops(host)[0]!.focus());
    await key(document.activeElement!, "End");
    expect({ active: active(), record: lastFileRecord(reads), key: tree.getState().selection?.key, posinset: document.activeElement?.getAttribute("aria-posinset") }).toEqual({ active: bigName(BIG - 1), record: bigRecord(BIG - 1), key: `${ROOT}:${bigRecord(BIG - 1)}`, posinset: String(BIG) });
    await key(document.activeElement!, "PageUp");
    expect({ active: active(), record: lastFileRecord(reads) }).toEqual({ active: bigName(BIG - 11), record: bigRecord(BIG - 11) });
    await key(document.activeElement!, "Home");
    expect({ active: active(), record: lastFileRecord(reads) }).toEqual({ active: bigName(0), record: bigRecord(0) });
    await key(document.activeElement!, "PageDown");
    expect({ active: active(), record: lastFileRecord(reads) }).toEqual({ active: bigName(10), record: bigRecord(10) });
    await key(document.activeElement!, "ArrowDown");
    expect({ active: active(), stops: stops(host).length }).toEqual({ active: bigName(11), stops: 1 });
  });

  test("a reveal of an entry far down a folder of 100,000 entries selects, focuses, and reads it", async () => {
    const at = BIG - 7;
    const { host, tree, reads } = await opened(bigRespond({ folderId: ROOT, record: bigRecord(at) }), bigName(at));
    expect({
      active: active(),
      selected: document.activeElement?.getAttribute("aria-selected"),
      posinset: document.activeElement?.getAttribute("aria-posinset"),
      display: tree.getState().selection?.display,
      stops: stops(host).length,
      reads: reads("readTreeFile").map((c) => c.payload.record),
    }).toEqual({ active: bigName(at), selected: "true", posinset: String(at + 1), display: bigName(at), stops: 1, reads: [bigRecord(at)] });
  });
});

describe("content and Blame (spec FR-026, FR-027, FR-034)", () => {
  const withFile = (kind: Kind, rest: Record<string, unknown>): Responder => (call) => (call.operation === "readTreeFile" ? ok(fileOf("README.md", kind, rest)) : standard(call));
  const pick = async (respond: Responder, label: string) => {
    const m = await opened(respond);
    await click(item(m.host, label));
    await settle();
    const content = m.host.querySelector('section[aria-label="Content of the selected file"]')!;
    const blame = [...content.querySelectorAll("button")].find((b) => text(b) === "Blame")!;
    return { ...m, content, blame };
  };

  test("text: plain, numbered, selectable lines; Blame is available and opens the BlameTreeFile source", async () => {
    const { content, blame, reads } = await pick(withFile("file", { content: b64("alpha\nbeta\n"), lines: 2 }), "README.md");
    const region = content.querySelector('[role="region"][aria-label="File content"]')!;
    expect(region.getAttribute("tabindex")).toBe("0");
    const codes = [...region.querySelectorAll(".select-text")].map(text);
    expect(codes).toEqual(["alpha", "beta"]);
    expect(region.closest(".select-text")).toBeNull();
    expect(blame.getAttribute("aria-disabled")).toBeNull();
    await click(blame);
    await settle();
    expect(reads("readBlame").map((c) => c.payload.source)).toEqual([{ treeId: TREE, folderId: ROOT, record: 1 }]);
  });

  test("UX9 (track 27): Blame opens at the first visible line", async () => {
    const { content, blame, tree, reads } = await pick(withFile("file", { content: b64("a\nb\nc\nd\n"), lines: 4 }), "README.md");
    const region = content.querySelector<HTMLElement>('[role="region"][aria-label="File content"]')!;
    const box = (top: number, height: number) => ({ top, height, bottom: top + height }) as DOMRect;
    region.getBoundingClientRect = () => box(100, 40);
    // The scroll moved two rows of 18 px above the region.
    for (const [i, row] of [...region.querySelectorAll<HTMLElement>("[data-line]")].entries()) row.getBoundingClientRect = () => box(100 + (i - 2) * 18, 18);
    const lines: (number | undefined)[] = [];
    const original = tree.blame;
    tree.blame = (inspection, line) => (lines.push(line), original(inspection, line));
    await click(blame);
    await settle();
    expect([lines, reads("readBlame").length]).toEqual([[3], 1]);
  });

  test("link: the target as text; Blame stays available", async () => {
    const { content, blame } = await pick(withFile("link", { content: b64("docs/changes.md"), lines: 1 }), "CHANGELOG.md, link");
    expect([...content.querySelectorAll(".select-text")].map(text)).toEqual(["docs/changes.md"]);
    expect(blame.getAttribute("aria-disabled")).toBeNull();
  });

  const reasons = [
    ["binary", "Binary file. Arbareto shows no content.", "Arbareto does not blame a binary file."],
    ["size", "This file is larger than 4 MiB. Arbareto shows no content.", "Arbareto does not blame a file larger than 4 MiB."],
    ["lines", "This file has more than 100,000 lines. Arbareto shows no content.", "Arbareto does not blame a file with more than 100,000 lines."],
    ["path", "This path name is not supported.", "This path name is not supported."],
  ] as const;
  for (const [reason, content_, blameText] of reasons)
    test(`reason ${reason}: the D9 content text, no lines, and Blame unavailable with the 005 reason`, async () => {
      const { content, blame, reads } = await pick(withFile("file", { reason }), "README.md");
      expect(text(content)).toContain(content_);
      expect(content.querySelector('[role="region"][aria-label="File content"]')).toBeNull();
      expect(blame.getAttribute("aria-disabled")).toBe("true");
      expect(text(document.getElementById(blame.getAttribute("aria-describedby")!))).toBe(blameText);
      await click(blame);
      expect(reads("readBlame").length).toBe(0);
    });

  test("submodule: the short ID of its commit as selectable text in the live region, nothing read beyond the entry, Blame unavailable with the 005 submodule reason", async () => {
    const { content, blame } = await pick(withFile("submodule", { reason: "submodule", oid: "0123456789abcdef".repeat(4).slice(0, 40) }), "vendor, submodule");
    expect([...content.querySelectorAll('[role="status"] .select-text')].map(text)).toEqual(["Submodule at 0123456789ab"]);
    expect(content.querySelector('[role="region"]')).toBeNull();
    expect(text(document.getElementById(blame.getAttribute("aria-describedby")!))).toBe("This path is a submodule. Open the submodule to blame its files.");
  });

  test("a content read gives text, a later Blame result gives the 005 binary reason, and Blame shows it until the file is selected again", async () => {
    const binary = { blame: false };
    const respond: Responder = (call) => {
      if (call.operation === "readBlame") {
        binary.blame = true;
        const refused = { reason: "binary" };
        expect(ReadBlameResult.safeParse(refused).success).toBe(true);
        return failed("BLAME_UNAVAILABLE", refused);
      }
      return withFile("file", { content: b64("text\n"), lines: 1 })(call);
    };
    const m = await pick(respond, "README.md");
    expect(m.blame.getAttribute("aria-disabled")).toBeNull();
    await click(m.blame);
    await settle();
    expect(binary.blame).toBe(true);
    await act(async () => m.inspection.closeBlame());
    const blame = () => [...m.content.querySelectorAll("button")].find((b) => text(b) === "Blame")!;
    expect(blame().getAttribute("aria-disabled")).toBe("true");
    expect(text(document.getElementById(blame().getAttribute("aria-describedby")!))).toBe("Arbareto does not blame a binary file.");
    await click(item(m.host, "build.sh, executable file"));
    await settle();
    await click(item(m.host, "README.md"));
    await settle();
    expect(blame().getAttribute("aria-disabled")).toBeNull();
  });
});
