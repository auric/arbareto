// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 026 T025: the search view (plan.md D7 texts, D7a keys, D8 states; data-model §7; spec FR-001 to FR-019).

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { ReadWorkingFileResult, SearchFilesResult } from "../../src/contracts/envelope";
import type { BridgeResponse, OnProgress } from "../../src/frontend/bridge";
import { findInFilesTarget } from "../../src/frontend/keyboard/shortcuts";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { contractChecked, fixtureId } from "./bridge-contract";
import { stubLayout, TARGET } from "./history-fake";
import { latinKeyCode } from "./key-codes";
import { hoverTooltip } from "./sync-fake";
import { expectTextRows, rowsOf } from "./text-heights";

printOrigin("../../src/frontend/history/SearchView.tsx", import.meta.dir);
printOrigin("../../src/frontend/state/file-search.ts", import.meta.dir);
printOrigin("../../src/frontend/views/HistoryView.tsx", import.meta.dir);
registerDom();

const { createRoot } = await import("react-dom/client");
const { SearchView, WorkingFilePane } = await import("../../src/frontend/history/SearchView");
const { HistoryListSlot } = await import("../../src/frontend/views/HistoryView");
const { createFileSearch } = await import("../../src/frontend/state/file-search");
const { createInspection } = await import("../../src/frontend/state/history-view");
type FileSearch = import("../../src/frontend/state/file-search").FileSearch;
type SearchScope = import("../../src/frontend/state/file-search").SearchScope;

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});
async function show(node: ReactNode) {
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
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
const text = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim();
const key = async (element: Element, k: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key: k, keyCode: latinKeyCode(k), bubbles: true, cancelable: true, ...init });
  await act(async () => void element.dispatchEvent(event));
  return event;
};
const click = (element: Element) => act(async () => (element as HTMLElement).click());
const type = async (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());

// ---- Fixtures ----

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
const C1 = "c".repeat(40);
const C2 = "d".repeat(40);
const VIEW = fixtureId(0x1001);
const COMMIT: SearchScope = { kind: "commit", viewId: VIEW, oid: C1 };
const WORKING: SearchScope = { kind: "workingTree" };

type Call = { operation: string; payload: Record<string, unknown>; operationId: string; resolve(response: BridgeResponse): void };
function double() {
  const calls: Call[] = [];
  const canceled: string[] = [];
  let n = 0;
  const pending = (operation: string) => (_target: unknown, payload: Record<string, unknown>, onProgress?: OnProgress) =>
    new Promise<BridgeResponse>((resolve) => {
      const operationId = fixtureId(0x3000 + ++n);
      calls.push({ operation, payload, operationId, resolve });
      queueMicrotask(() => onProgress?.({ requestId: "r", operationId, state: "accepted", counters: {} } as never));
    });
  const bridge = contractChecked({
    searchFiles: pending("searchFiles"),
    readWorkingFile: pending("readWorkingFile"),
    cancel: (payload: { operationId: string }) => {
      canceled.push(payload.operationId);
      calls.find((c) => c.operationId === payload.operationId)?.resolve({ requestId: null, operationId: payload.operationId, state: "canceled" } as BridgeResponse);
      return Promise.resolve({ requestId: null, state: "succeeded" } as BridgeResponse);
    },
  });
  const searches = () => calls.filter((c) => c.operation === "searchFiles" && !("probeOnly" in c.payload));
  return { bridge, calls, canceled, searches, probe: () => calls.find((c) => "probeOnly" in c.payload) };
}
const checked = (result: unknown, schema: { parse(v: unknown): unknown } = SearchFilesResult) => (schema.parse(result), result);
const succeeded = (result: unknown, schema?: { parse(v: unknown): unknown }): BridgeResponse =>
  ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "succeeded", repositoryGeneration: 1, result: checked(result, schema) }) as BridgeResponse;
const failed = (code: string, result?: unknown): BridgeResponse => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "failed", code, ...(result === undefined ? {} : { result: checked(result) }) }) as BridgeResponse;
const PROBE_PASS = { installationId: fixtureId(0x77), fixed: "pass", regex: "pass" };

type G = [path: string, lines: [line: number, column: number, text: string, shortened?: boolean][]];
function result(scope: SearchScope, groups: G[], state: object = groups.length === 0 ? { kind: "noMatches" } : { kind: "complete" }, stderrText: string | null = null) {
  const g = groups.map(([path, lines]) => ({ pathBytes: b64(path), pathText: path, matches: lines.map(([line, column, t, shortened]) => ({ line, column, lineBytes: b64(t), shortened: shortened ?? false })) }));
  return { searchId: fixtureId(0x5000 + Math.floor(Math.random() * 0xfff)), scope, groups: g, matchCount: g.reduce((s, x) => s + x.matches.length, 0), fileCount: g.length, state, stderrText };
}
const THREE: G[] = [
  ["src/auth/login.ts", [
    [18, 17, "export function login(user) {"],
    [120, 10, "  return login(retryUser);"],
  ]],
  ["docs/guide: login.md", [[3, 8, "- Call login( once."]]],
];

async function mount(scope: SearchScope = COMMIT, current: SearchScope | null = scope, probe: BridgeResponse | null = succeeded(PROBE_PASS)) {
  const d = double();
  const search = createFileSearch(d.bridge, TARGET);
  let backs = 0;
  search.open(scope);
  const host = await show(<SearchView search={search} current={current} onBack={() => void backs++} />);
  await settle();
  if (probe !== null) {
    await act(async () => d.probe()!.resolve(probe));
    await settle();
  }
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Text to find"]')!;
  return { d, search, host, field, backs: () => backs };
}
const button = (host: Element, name: string) => [...host.querySelectorAll("button")].find((b) => text(b) === name || b.getAttribute("aria-label") === name)!;
const status = (host: Element) => text(host.querySelector('[role="status"]')!);
async function run(m: Awaited<ReturnType<typeof mount>>, value = "login(") {
  await type(m.field, value);
  await key(m.field, "Enter");
  await settle();
  return m.d.searches().at(-1)!;
}
async function done(m: Awaited<ReturnType<typeof mount>>, response: BridgeResponse, value?: string) {
  const call = await run(m, value);
  await act(async () => call.resolve(response));
  await settle();
  return call;
}

// ---- Tests ----

describe("026 search view: open, probe, and empty state (plan.md D8 state 1)", () => {
  test("the view sends the probe, shows the probe text, waits with the controls, and moves the focus to the text field", async () => {
    const m = await mount(COMMIT, COMMIT, null);
    expect(m.d.probe()?.payload).toEqual({ probeOnly: true });
    expect(status(m.host)).toBe("Checking how this Git searches text…");
    expect(document.activeElement).toBe(m.field);
    expect(m.field.placeholder).toBe("Find text in files");
    expect(button(m.host, "Search").hasAttribute("disabled") || button(m.host, "Search").getAttribute("aria-disabled") === "true").toBe(true);
    await act(async () => m.d.probe()!.resolve(succeeded(PROBE_PASS)));
    await settle();
    expect(status(m.host)).toBe("");
  });

  test("the headings name the scope (plan.md D7)", async () => {
    const a = await mount(COMMIT);
    expect(text(a.host.querySelector("h2")!)).toBe(`Find in files: ${C1.slice(0, 12)}`);
    const b = await mount(WORKING);
    expect(text(b.host.querySelector("h2")!)).toBe("Find in files: working tree");
  });

  test("the options: Match case and Regular expression always, Include untracked files only for the working tree", async () => {
    const a = await mount(COMMIT);
    expect(button(a.host, "Match case").getAttribute("aria-pressed")).toBe("false");
    expect(button(a.host, "Regular expression").getAttribute("aria-pressed")).toBe("false");
    expect(button(a.host, "Include untracked files")).toBeUndefined();
    const b = await mount(WORKING);
    const untracked = button(b.host, "Include untracked files");
    await click(untracked);
    expect(untracked.getAttribute("aria-pressed")).toBe("true");
    await done(b, succeeded(result(WORKING, [])));
    expect(b.d.searches()[0]!.payload).toEqual({ scope: WORKING, text: "login(", mode: "fixed", matchCase: false, includeUntracked: true });
  });

  test("the scope picker offers Working tree and the selected commit, plus the current scope after the History selection moved", async () => {
    const m = await mount(COMMIT, { kind: "commit", viewId: VIEW, oid: C2 });
    const select = m.host.querySelector<HTMLSelectElement>('select[aria-label="Search in"]')!;
    expect([...select.options].map((o) => o.text)).toEqual(["Working tree", `Commit ${C2.slice(0, 12)}`, `Commit ${C1.slice(0, 12)}`]);
    expect(select.selectedOptions[0]!.text).toBe(`Commit ${C1.slice(0, 12)}`);
    expect(text(m.host.querySelector("label")!)).toContain("Search in");
  });

  test("accessible names and tooltips name each key (plan.md D7, D7a)", async () => {
    const m = await mount(COMMIT);
    const back = button(m.host, "Back to History");
    expect(back.getAttribute("aria-keyshortcuts")).toBe("Escape");
    expect(await hoverTooltip(back)).toEqual(["Back to History (Esc)"]);
    await type(m.field, "x");
    expect(await hoverTooltip(button(m.host, "Search"))).toEqual(["Search (Enter)"]);
    expect(m.host.querySelector('[role="search"]')).not.toBeNull();
  });
});

describe("026 search view: run, Cancel, and results (plan.md D8 states 2, 3, 5)", () => {
  test("running shows Searching… and Cancel with no count; Cancel shows Search canceled.", async () => {
    const m = await mount();
    const call = await run(m);
    expect(status(m.host)).toBe("Searching…");
    expect(status(m.host)).not.toMatch(/\d/);
    const cancel = button(m.host, "Cancel");
    expect(await hoverTooltip(cancel)).toEqual(["Cancel (Esc)"]);
    await click(cancel);
    await settle();
    expect(m.d.canceled).toEqual([call.operationId]);
    expect(status(m.host)).toBe("Search canceled.");
  });

  test("Escape in the text field cancels a running search and does not leave the view", async () => {
    const m = await mount();
    await run(m);
    await key(m.field, "Escape");
    await settle();
    expect(status(m.host)).toBe("Search canceled.");
    expect(m.backs()).toBe(0);
  });

  test("Enter during a composition starts no search", async () => {
    const m = await mount();
    await type(m.field, "login(");
    await key(m.field, "Enter", { isComposing: true });
    await settle();
    expect(m.d.searches()).toHaveLength(0);
  });

  test("Escape during a composition cancels no running search", async () => {
    const m = await mount();
    await run(m);
    await key(m.field, "Escape", { isComposing: true });
    await settle();
    expect(m.d.canceled).toEqual([]);
    expect(status(m.host)).toBe("Searching…");
  });

  test("Escape outside the text field and Back return to History", async () => {
    const m = await mount();
    await key(button(m.host, "Match case"), "Escape");
    expect(m.backs()).toBe(1);
    await click(button(m.host, "Back to History"));
    expect(m.backs()).toBe(2);
  });

  test("a complete result shows the summary and the groups in Git's order", async () => {
    const m = await mount();
    await done(m, succeeded(result(COMMIT, THREE)));
    expect(status(m.host)).toBe(`3 matches in 2 files in commit ${C1.slice(0, 12)}. Binary files are not searched.`);
    const rows = [...m.host.querySelectorAll('[role="tree"][aria-label="Search results"] [role="treeitem"]')];
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["src/auth/login.ts (2)", "18:17 export function login(user) {", "120:10   return login(retryUser);", "docs/guide: login.md (1)", "3:8 - Call login( once."]);
    expect(rows.map((r) => r.getAttribute("aria-level"))).toEqual(["1", "2", "2", "1", "2"]);
  });

  test("018 FR-017: the rows follow the font and the text size", async () => {
    const m = await mount();
    await done(m, succeeded(result(COMMIT, THREE)));
    await expectTextRows(20, 5, () => rowsOf(m.host.querySelector('[role="tree"][aria-label="Search results"]')!, '[role="treeitem"]'));
  });

  test("the singular form at 1, and the working tree in sentences", async () => {
    const m = await mount(WORKING);
    await done(m, succeeded(result(WORKING, [["a.txt", [[1, 1, "login("]]]])));
    expect(status(m.host)).toBe("1 match in 1 file in the working tree. Binary files are not searched.");
  });

  test("no matches", async () => {
    const m = await mount();
    await done(m, succeeded(result(COMMIT, [])));
    expect(status(m.host)).toBe(`No matches in commit ${C1.slice(0, 12)}.`);
    expect(m.host.querySelector('[role="tree"]')).toBeNull();
  });

  test.each([
    ["SEARCH_MATCHES", "Search stopped at 10,000 matches."],
    ["SEARCH_OUTPUT_BYTES", "Search stopped at 64 MiB of Git output."],
    ["SEARCH_RESULT_BYTES", "Search stopped at the result size limit."],
  ])("a limited result %s shows the limit text and the shown count", async (reason, limitText) => {
    const m = await mount();
    await done(m, succeeded(result(COMMIT, THREE, { kind: "limited", reason })));
    expect([...m.host.querySelectorAll('[role="status"] p')].map(text)).toEqual([limitText, "3 matches in 2 files are shown."]);
  });

  test("stderr: the notice and the Git output control", async () => {
    const m = await mount();
    await done(m, succeeded(result(COMMIT, THREE, { kind: "complete" }, "error: sample read problem")));
    expect(status(m.host)).toContain("Git reported problems. The result can be incomplete.");
    const output = button(m.host, "Git output");
    expect(output.getAttribute("aria-expanded")).toBe("false");
    await click(output);
    expect(text(m.host.querySelector("pre")!)).toBe("error: sample read problem");
  });

  test("Git failed shows the GIT_FAILED text and the Git text behind Git output", async () => {
    const m = await mount();
    await done(m, failed("GIT_FAILED", { stderrText: "fatal: sample" }));
    expect(status(m.host)).toBe("Git cannot run this search. (GIT_FAILED)");
    await click(button(m.host, "Git output"));
    expect(text(m.host.querySelector("pre")!)).toBe("fatal: sample");
  });

  test("a late response of an older search changes nothing (data-model §7)", async () => {
    const m = await mount();
    const first = await run(m, "one");
    const second = await run(m, "two");
    expect(m.d.canceled).toContain(first.operationId);
    await act(async () => first.resolve(succeeded(result(COMMIT, THREE))));
    await settle();
    expect(status(m.host)).toBe("Searching…");
    await act(async () => second.resolve(succeeded(result(COMMIT, []))));
    await settle();
    expect(status(m.host)).toBe(`No matches in commit ${C1.slice(0, 12)}.`);
  });
});

describe("026 search view: refusals and unavailable states (plan.md D8 state 6)", () => {
  test("a backslash followed by E in fixed mode shows the 002 text and sends no search", async () => {
    const m = await mount();
    await run(m, "a\\Eb");
    expect(m.d.searches()).toHaveLength(0);
    expect(status(m.host)).toBe('Cannot search this text. It holds a backslash followed by "E" (\\E). Remove it and press Enter again.');
  });

  test("regex mode sends the same text (spec FR-010)", async () => {
    const m = await mount();
    await click(button(m.host, "Regular expression"));
    await run(m, "a\\Eb");
    expect(m.d.searches()[0]!.payload).toMatchObject({ text: "a\\Eb", mode: "regex" });
  });

  test("text longer than 1,024 bytes shows the 002 length text", async () => {
    const m = await mount();
    await run(m, "é".repeat(513));
    expect(m.d.searches()).toHaveLength(0);
    expect(status(m.host)).toBe("Cannot search this text. It is longer than 1,024 bytes in UTF-8. Shorten it and press Enter again.");
  });

  test("a failed regex probe makes the regex toggle unavailable with its reason", async () => {
    const m = await mount(COMMIT, COMMIT, succeeded({ ...PROBE_PASS, regex: "fail" }));
    const regex = button(m.host, "Regular expression");
    expect(regex.getAttribute("aria-disabled") === "true" || regex.hasAttribute("disabled")).toBe(true);
    const reason = document.getElementById(regex.getAttribute("aria-describedby")!)!;
    expect(text(reason)).toBe("This Git cannot search with regular expressions.");
  });

  test("a regex option kept from before a failed regex probe sends a fixed search", async () => {
    const d = double();
    const search = createFileSearch(d.bridge, TARGET);
    search.setOptions({ regex: true });
    search.open(COMMIT);
    await act(async () => d.probe()!.resolve(succeeded({ ...PROBE_PASS, regex: "fail" })));
    search.setText("login(");
    await act(async () => void search.search());
    expect(d.searches()[0]!.payload).toMatchObject({ mode: "fixed" });
  });

  // Control: map `unknown` to `fail` in `probe()`, and this case turns red.
  test("a regex probe run that did not complete keeps the regex toggle available, and the next open probes again", async () => {
    const m = await mount(COMMIT, COMMIT, succeeded({ ...PROBE_PASS, regex: "unknown" }));
    const probes = () => m.d.calls.filter((c) => "probeOnly" in c.payload);
    const regex = button(m.host, "Regular expression");
    expect(regex.getAttribute("aria-disabled") === "true" || regex.hasAttribute("disabled")).toBe(false);
    expect(text(m.host)).not.toContain("This Git cannot search with regular expressions.");
    await click(regex);
    const call = await done(m, failed("GIT_FAILED"));
    expect(call.payload).toMatchObject({ mode: "regex" });
    expect(status(m.host)).toBe("Git cannot run this search. (GIT_FAILED)");
    await act(async () => m.search.open(COMMIT));
    expect(probes()).toHaveLength(2);
    await act(async () => probes()[1]!.resolve(succeeded(PROBE_PASS)));
    await act(async () => m.search.open(COMMIT));
    expect(probes()).toHaveLength(2);
  });

  test("a matching refusal of the probe shows Matching unavailable and blocks the search", async () => {
    const m = await mount(COMMIT, COMMIT, failed("SEARCH_UNSUPPORTED", { reason: "matching" }));
    expect(status(m.host)).toBe("This Git cannot search text with the required case rules. Search is not available.");
    expect(m.field.readOnly).toBe(true);
    expect(m.field.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(m.field);
    await key(m.field, "Enter");
    expect(m.d.searches()).toHaveLength(0);
    await key(button(m.host, "Match case"), "Escape");
    expect(m.backs()).toBe(1);
  });

  test("a failed fixed probe shows Matching unavailable", async () => {
    const m = await mount(COMMIT, COMMIT, succeeded({ ...PROBE_PASS, fixed: "fail" }));
    expect(status(m.host)).toBe("This Git cannot search text with the required case rules. Search is not available.");
  });

  test("a regex refusal of the service shows Regex unavailable", async () => {
    const m = await mount();
    await click(button(m.host, "Regular expression"));
    await done(m, failed("SEARCH_UNSUPPORTED", { reason: "regex" }));
    expect(status(m.host)).toBe("This Git cannot search with regular expressions.");
  });
});

describe("026 search view: the results tree (arbareto-ux one Tab stop with roving focus)", () => {
  async function tree() {
    const m = await mount();
    await done(m, succeeded(result(COMMIT, THREE)));
    const t = m.host.querySelector('[role="tree"]')!;
    const items = () => [...t.querySelectorAll<HTMLElement>('[role="treeitem"]')];
    return { ...m, t, items };
  }
  const stops = (items: HTMLElement[]) => items.filter((i) => i.tabIndex === 0);

  test("the tree has one Tab stop, and the arrow keys move it", async () => {
    const m = await tree();
    expect(stops(m.items())).toHaveLength(1);
    expect(stops(m.items())[0]!.getAttribute("aria-level")).toBe("1");
    stops(m.items())[0]!.focus();
    await key(document.activeElement!, "ArrowDown");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("18:17 export function login(user) {");
    expect(stops(m.items())).toHaveLength(1);
    await key(document.activeElement!, "End");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("3:8 - Call login( once.");
    await key(document.activeElement!, "Home");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("src/auth/login.ts (2)");
  });

  test("an arrow key on a match selects it at once", async () => {
    const m = await tree();
    stops(m.items())[0]!.focus();
    await key(document.activeElement!, "ArrowDown");
    expect(document.activeElement?.getAttribute("aria-selected")).toBe("true");
    expect(m.search.getState().selected).toEqual({ group: 0, match: 0 });
  });

  test("Left and Right collapse and expand a group; Left on a match moves to its group", async () => {
    const m = await tree();
    const group = stops(m.items())[0]!;
    group.focus();
    await key(group, "ArrowLeft");
    expect(m.items().find((i) => i.getAttribute("aria-level") === "1")!.getAttribute("aria-expanded")).toBe("false");
    expect(m.items()).toHaveLength(3);
    await key(document.activeElement!, "ArrowRight");
    expect(m.items()).toHaveLength(5);
    await key(document.activeElement!, "ArrowRight");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("18:17 export function login(user) {");
    await key(document.activeElement!, "ArrowLeft");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("src/auth/login.ts (2)");
  });

  test("a shortened line has the shortened text as its description and tooltip", async () => {
    const m = await mount();
    await done(m, succeeded(result(COMMIT, [["a.txt", [[412, 1, "login(aaaa", true]]]])));
    const row = m.host.querySelector('[data-match="0:0"]')!;
    expect(row.getAttribute("aria-description")).toBe("Line shortened to 1,024 bytes.");
    expect(await hoverTooltip(row)).toEqual(["412:1 login(aaaa", "Line shortened to 1,024 bytes."]);
  });
});

describe("026 search view: the working-file read (plan.md D5, contract Δ2)", () => {
  const working = (lineState: "same" | "changed") => ({ pathBytes: b64("src/auth/login.ts"), state: "text", content: b64("a\nb\nc\n"), lines: 3, lineState });

  async function selectWorking(m: Awaited<ReturnType<typeof mount>>) {
    await done(m, succeeded(result(WORKING, THREE)));
    const pane = await show(<WorkingFilePane search={m.search} />);
    await click(m.host.querySelector('[data-match="0:1"]')!);
    await settle();
    return { pane, call: m.d.calls.at(-1)! };
  }

  test("a working-tree match reads the working file and shows the pane with the line mark", async () => {
    const m = await mount(WORKING);
    const { pane, call } = await selectWorking(m);
    expect(call.operation).toBe("readWorkingFile");
    expect(call.payload).toEqual({ pathBytes: b64("src/auth/login.ts"), line: 120, expectedLineBytes: b64("  return login(retryUser);"), shortened: false });
    await act(async () => call.resolve(succeeded(working("same"), ReadWorkingFileResult)));
    await settle();
    expect(text(pane.querySelector("h3")!)).toBe("Working file");
    expect(pane.querySelector('[role="status"]')).toBeNull();
  });

  test("a changed line shows the Line changed notice", async () => {
    const m = await mount(WORKING);
    const { pane, call } = await selectWorking(m);
    await act(async () => call.resolve(succeeded(working("changed"), ReadWorkingFileResult)));
    await settle();
    expect(text(pane.querySelector('[role="status"]')!)).toBe("This line changed after the search. Search again.");
  });

  test("the pane shows the lines with the File tree content renderer (T033)", async () => {
    const m = await mount(WORKING);
    const { pane, call } = await selectWorking(m);
    const lines = Array.from({ length: 130 }, (_, i) => (i === 119 ? "<b>https://example.invalid</b>" : `line ${i + 1}`));
    await act(async () => call.resolve(succeeded({ ...working("same"), content: b64(`${lines.join("\r\n")}\r\n`), lines: 130 }, ReadWorkingFileResult)));
    await settle();
    const region = pane.querySelector<HTMLElement>('[role="region"]')!;
    expect(region.getAttribute("aria-label")).toBe("File content");
    expect(region.tabIndex).toBe(0);
    // Plan.md D7a does not list this pane as a Ctrl+Shift+F scope.
    expect(findInFilesTarget(region)).toBeNull();
    const rows = [...region.querySelectorAll<HTMLElement>("[data-line]")];
    expect(rows).toHaveLength(130);
    expect(rows.filter((r) => r.hasAttribute("data-marked")).map((r) => r.dataset.line)).toEqual(["120"]);
    expect(rows[119]!.lastElementChild!.textContent).toContain("<b>https://example.invalid</b>");
    expect(region.querySelector("a, b")).toBeNull();
  });

  test.each([
    ["tooLarge", "This file is larger than 4 MiB. Arbareto shows no content."],
    ["tooManyLines", "This file has more than 100,000 lines. Arbareto shows no content."],
    ["missing", "Working file did not load: missing"],
    ["link", "Working file did not load: link"],
  ])("a working file in the state %s shows its reason and no content", async (state, shown) => {
    const m = await mount(WORKING);
    const { pane, call } = await selectWorking(m);
    await act(async () => call.resolve(succeeded({ pathBytes: b64("src/auth/login.ts"), state }, ReadWorkingFileResult)));
    await settle();
    expect(text(pane)).toContain(shown);
    expect(pane.querySelector("[data-line]")).toBeNull();
  });

  test("a file with fewer lines than the match line shows the notice and marks no line", async () => {
    const m = await mount(WORKING);
    const { pane, call } = await selectWorking(m);
    await act(async () => call.resolve(succeeded({ ...working("changed"), lineState: "beyond" }, ReadWorkingFileResult)));
    await settle();
    expect(text(pane.querySelector('[role="status"]')!)).toBe("This line changed after the search. Search again.");
    expect(pane.querySelectorAll("[data-line]")).toHaveLength(3);
    expect(pane.querySelector("[data-marked]")).toBeNull();
  });

  /** The pane with the loaded match 1:0, which is the last row. */
  async function openLast() {
    const m = await mount(WORKING);
    const { pane, call } = await selectWorking(m);
    await act(async () => call.resolve(succeeded(working("same"), ReadWorkingFileResult)));
    const last = () => [...m.host.querySelectorAll<HTMLElement>('[role="treeitem"]')].at(-1)!;
    await click(last());
    const reads = () => m.d.calls.filter((c) => c.operation === "readWorkingFile");
    const answer = async (at: number, result: object) => {
      await act(async () => reads()[at]!.resolve(succeeded({ ...working("same"), ...result }, ReadWorkingFileResult)));
      await settle();
    };
    await answer(1, { content: b64("old\n"), lines: 1, lineState: "beyond" });
    return { m, pane, reads, answer, last };
  }

  // Control mutation: `openMenu` or `move` selects an open match again.
  test("a right-click on the open match and the end keys on the last match read nothing", async () => {
    const { pane, reads, last } = await openLast();
    const line = pane.querySelector("[data-line]");
    last().focus();
    for (const k of ["ArrowDown", "End", "PageDown"]) await key(last(), k);
    await act(async () => void last().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    await settle();
    expect(reads()).toHaveLength(2);
    expect(line).not.toBeNull();
    expect(pane.querySelector("[data-line]")).toBe(line);
  });

  test("a click and Enter on the open match read the file again and keep the content until the read ends", async () => {
    const { pane, reads, answer, last } = await openLast();
    await click(last());
    expect(reads()).toHaveLength(3);
    expect(text(pane)).toContain("old");
    await answer(2, { content: b64("new\n"), lines: 1, lineState: "beyond" });
    expect(text(pane)).toContain("new");
    expect(text(pane)).not.toContain("old");
    last().focus();
    await key(last(), "Enter");
    expect(reads()).toHaveLength(4);
    await act(async () => reads()[3]!.resolve(succeeded({ pathBytes: b64("src/auth/login.ts"), state: "missing" }, ReadWorkingFileResult)));
    await settle();
    expect(text(pane)).toContain("Working file did not load: missing");
    expect(pane.querySelector("[data-line]")).toBeNull();
  });

  // Control mutation: drop the `event.repeat` check.
  test("a held Enter on the open match starts one read", async () => {
    const { reads, last } = await openLast();
    last().focus();
    await key(last(), "Enter");
    for (let i = 0; i < 3; i++) await key(last(), "Enter", { repeat: true });
    expect(reads()).toHaveLength(3);
  });

  test("a late answer of an older read changes nothing", async () => {
    const { pane, reads, answer, last } = await openLast();
    await click(last());
    await click(last());
    expect(reads()).toHaveLength(4);
    await answer(2, { content: b64("late\n"), lines: 1, lineState: "beyond" });
    expect(text(pane)).not.toContain("late");
    await answer(3, { content: b64("newest\n"), lines: 1, lineState: "beyond" });
    expect(text(pane)).toContain("newest");
  });

  // Control mutation: drop the `scrollToIndex` call of `Lines`.
  test("above 200 lines, the pane renders the marked line and scrolls it into view", async () => {
    const m = await mount(WORKING);
    const { pane, call } = await selectWorking(m);
    await act(async () => call.resolve(succeeded({ ...working("same"), content: b64("x\n".repeat(1000)), lines: 1000 }, ReadWorkingFileResult)));
    await settle();
    expect([...pane.querySelectorAll<HTMLElement>("[data-marked]")].map((e) => e.dataset.line)).toEqual(["120"]);
    expect(pane.querySelectorAll("[data-line]").length).toBeLessThan(200);
    const region = pane.querySelector<HTMLElement>('[role="region"]')!;
    // Lines of 18 px in a region of 800 px: line 120 is at 2,142 px.
    expect(region.scrollTop).toBeGreaterThan(2142 + 18 - 800);
    expect(region.scrollTop).toBeLessThan(2142);
  });

  test("a commit match sends no working-file read", async () => {
    const m = await mount();
    await done(m, succeeded(result(COMMIT, THREE)));
    await click(m.host.querySelector('[data-match="0:0"]')!);
    expect(m.d.calls.some((c) => c.operation === "readWorkingFile")).toBe(false);
  });
});

describe("026 search view: the History list slot (plan.md D8, spec FR-001)", () => {
  test("the view replaces the History list, and Back shows the list again", async () => {
    const d = double();
    const search: FileSearch = createFileSearch(d.bridge, TARGET);
    const inspection = createInspection({ readCommitChanges: () => new Promise(() => {}), readCommitFile: () => new Promise(() => {}), readBlame: () => new Promise(() => {}), readCompareChanges: () => new Promise(() => {}), cancel: () => Promise.resolve({} as BridgeResponse) }, TARGET);
    const host = await show(
      <HistoryListSlot inspection={inspection} onSelectCommit={() => {}} fileSearch={search} current={COMMIT}>
        <div role="listbox" tabIndex={0} aria-label="History" />
      </HistoryListSlot>,
    );
    const list = host.querySelector('[role="listbox"]')!.parentElement!;
    expect(list.hidden).toBe(false);
    await act(async () => search.open(COMMIT));
    await settle();
    expect(list.hidden).toBe(true);
    expect(host.querySelector('[data-slot="search-view"]')).not.toBeNull();
    await click(button(host, "Back to History"));
    await settle();
    expect(list.hidden).toBe(false);
    expect(host.querySelector('[data-slot="search-view"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[role="listbox"]'));
  });
});
