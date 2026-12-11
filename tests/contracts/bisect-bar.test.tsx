// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { afterEach, describe, expect, mock, test } from "bun:test";
import { act, type ReactNode } from "react";
import { BisectState } from "../../src/contracts/envelope";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { describedBy } from "./commit-fake";
import { button, click, keyboardFocus, press, settle, text, tooltipText } from "./sync-fake";

// tasks.md T060 (feature 024, WP5). Story US1. Spec FR-005, FR-006, FR-012 to FR-014, FR-020, FR-023 to FR-026, FR-041. Plan.md D6, D11 "Bar", "Buttons", "Approved texts (late batch)".
// User decision 2026-12-11: no "Show bisect range only" toggle; the bar can wrap to two rows; Stop bisect is a normal button.

printOrigin("../../src/frontend/history/BisectBar.tsx", import.meta.dir);
printOrigin("../../src/frontend/history/bisect-texts.ts", import.meta.dir);
registerDom();
const { createRoot } = await import("react-dom/client");
const { BisectBar } = await import("../../src/frontend/history/BisectBar");
type Props = Parameters<typeof BisectBar>[0];

const BAD = "4e0d8a6b1c2d".padEnd(40, "1");
const GOOD = "3b7e1c4d5e6f".padEnd(40, "2");
const HEAD = "b93a2f1a2b3c".padEnd(40, "3");
const SKIP = "d15c7b3c4d5e".padEnd(40, "4");
const short = (oid: string) => oid.slice(0, 12);

/** A `readBisect` state that passes the contract refine. */
const state = (fields: Partial<BisectState>): BisectState =>
  BisectState.parse({ state: "testing", bad: BAD, good: [GOOD], skip: [], head: HEAD, rangeCount: 24, ancestorsOk: true, mergeBase: null, firstBad: null, possible: null, headMarked: false, ...fields });

// Plan.md D11 "Bar", "Buttons", "Unsupported reasons", and "Approved texts (late batch)".
const STOP = "Stop bisect…";
const TESTING_CONTROLS = ["Good", "Bad", "Skip", "Check out next commit", STOP];
const RUNNING = "A Git operation is running. Its progress and Cancel are in the status bar.";
const DIRTY = "You have changes to tracked files. Commit or stash them first.";
const ALREADY = "This commit already has a bisect mark.";
const BUSY = "Bisect step running";
const OPERATIONS = [
  ["merging", "A merge is in progress. Finish or abort it first."],
  ["rebasing", "A rebase is in progress. Finish or abort it first."],
  ["cherry-picking", "A cherry-pick is in progress. Finish or abort it first."],
  ["reverting", "A revert is in progress. Finish or abort it first."],
  ["sequencer-active", "A cherry-pick or revert sequence is in progress. Finish or abort it first."],
  // Main-session decision 2026-12-11: the NoticeBand sentence alone.
  ["unknown", "Arbareto cannot identify the Git operation in progress."],
] as const;

const STATES: { name: string; bisect: BisectState; subject?: string; text: string; controls: string[] }[] = [
  { name: "waiting-good", bisect: state({ state: "waiting-good", good: [], head: BAD, rangeCount: null }), text: "Bisect: mark a good commit.", controls: [STOP] },
  { name: "waiting-bad", bisect: state({ state: "waiting-bad", bad: null, rangeCount: null }), text: "Bisect: mark a bad commit.", controls: [STOP] },
  { name: "waiting-both", bisect: state({ state: "waiting-both", bad: null, good: [], rangeCount: null }), text: "Bisect: mark a bad commit and a good commit.", controls: [STOP] },
  { name: "testing", bisect: state({}), text: `Bisect: test the current commit ${short(HEAD)}. 23 commits left.`, controls: TESTING_CONTROLS },
  { name: "testing with 1 commit left", bisect: state({ rangeCount: 2 }), text: `Bisect: test the current commit ${short(HEAD)}. 1 commit left.`, controls: TESTING_CONTROLS },
  {
    name: "testing with mergeBase",
    bisect: state({ ancestorsOk: false, mergeBase: SKIP, head: SKIP, rangeCount: 10 }),
    text: `Bisect: test the current commit ${short(SKIP)}. 9 commits left. Git tests a merge base first: ${short(SKIP)}.`,
    controls: TESTING_CONTROLS,
  },
  { name: "testing with headMarked", bisect: state({ head: GOOD, headMarked: true, rangeCount: 12 }), text: `Bisect: test the current commit ${short(GOOD)}. 11 commits left. Git did not check out the next commit.`, controls: TESTING_CONTROLS },
  { name: "result", bisect: state({ state: "result", rangeCount: 1, firstBad: BAD, head: BAD }), subject: "Round tab stops to whole pixels", text: `First bad commit: ${short(BAD)} Round tab stops to whole pixels`, controls: ["Select commit", STOP] },
  { name: "only-skipped", bisect: state({ state: "only-skipped", rangeCount: 3, skip: [HEAD, SKIP].toSorted(), possible: [BAD, HEAD, SKIP].toSorted() }), text: "Bisect cannot find one commit. The first bad commit is one of 3 commits.", controls: [STOP] },
  ...(
    [
      ["too-many-marks", "it has too many good marks for Arbareto"],
      ["custom-terms", "it uses other terms than good and bad"],
      ["path-filter", "it uses a path filter"],
      ["first-parent", "it follows first parents only"],
      ["no-checkout", "it does not check out commits"],
      ["reset-when-found", "it stops by itself when it finds the commit"],
    ] as const
  ).map(([reason, words]) => ({ name: `unsupported ${reason}`, bisect: state({ state: "unsupported", reason }), text: `Continue this bisect in a terminal. Reason: ${words}.`, controls: [STOP] })),
  { name: "inconsistent", bisect: state({ state: "inconsistent", rangeCount: 0 }), text: "The bisect marks do not agree. A good commit can be newer than the bad commit. Stop the bisect.", controls: [STOP] },
  { name: "unknown", bisect: state({ state: "unknown", bad: null, good: [], rangeCount: null }), text: "Arbareto cannot read the bisect state.", controls: ["Refresh", STOP] },
];

const unmounts: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const unmount of unmounts.splice(0)) await unmount();
});

type Calls = { mark: string[]; next: number; select: string[]; refresh: number; stop: number };
let rerender: (fields: Partial<Props>) => Promise<void> = async () => {};

async function show(fields: Partial<Props>): Promise<Calls> {
  const calls: Calls = { mark: [], next: 0, select: [], refresh: 0, stop: 0 };
  let props: Props = {
    bisect: state({}),
    subject: null,
    busy: false,
    running: false,
    trackedChanges: false,
    operationState: "normal",
    onMark: (m) => void calls.mark.push(m),
    onNext: () => void calls.next++,
    onSelect: (oid) => void calls.select.push(oid),
    onRefresh: () => void calls.refresh++,
    onStop: () => void calls.stop++,
    ...fields,
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const render = (node: ReactNode) => act(async () => root.render(node));
  rerender = async (next) => {
    props = { ...props, ...next };
    await render(<BisectBar {...props} />);
    await settle();
  };
  await render(<BisectBar {...props} />);
  await settle();
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return calls;
}

const bar = () => document.querySelector<HTMLElement>('section[aria-label="Bisect"]');
const status = () => bar()!.querySelector<HTMLElement>('[role="status"]')!;
const controls = () => [...bar()!.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? text(b));
const unavailable = (label: string) => button(label, bar()!).getAttribute("aria-disabled") === "true";

describe("bar states (plan.md D6, spec FR-020, FR-023 to FR-026)", () => {
  for (const s of STATES) {
    test(`${s.name}: the region "Bisect" shows "${s.text}" and the controls ${s.controls.join(", ")}`, async () => {
      await show({ bisect: s.bisect, subject: s.subject ?? null });
      expect(bar()).not.toBeNull();
      expect(text(status())).toBe(s.text);
      expect(controls()).toEqual(s.controls);
      for (const label of s.controls) expect(unavailable(label)).toBe(label === "Good" || label === "Bad" || label === "Skip" ? s.bisect.headMarked : false);
    });
  }

  test("the state none shows no bar", async () => {
    await show({ bisect: state({ state: "none", bad: null, good: [], rangeCount: null }) });
    expect(bar()).toBeNull();
  });

  test("no state shows the dropped toggle Show bisect range only (user decision 2026-12-11)", async () => {
    for (const s of STATES) {
      await show({ bisect: s.bisect, subject: s.subject ?? null });
      expect(text(bar()!)).not.toContain("Show bisect range only");
      expect(bar()!.querySelector("[aria-pressed]")).toBeNull();
      for (const unmount of unmounts.splice(0)) await unmount();
    }
  });

  test("each control has an icon and an accessible name", async () => {
    for (const s of [STATES.find((x) => x.name === "testing")!, STATES.find((x) => x.name === "result")!, STATES.find((x) => x.name === "unknown")!]) {
      await show({ bisect: s.bisect, subject: s.subject ?? null });
      for (const b of bar()!.querySelectorAll("button")) {
        expect((b.getAttribute("aria-label") ?? text(b)).length).toBeGreaterThan(0);
        expect(b.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      }
      for (const unmount of unmounts.splice(0)) await unmount();
    }
  });
});

describe("controls (spec FR-012 to FR-014, plan.md D6)", () => {
  test("Good, Bad, Skip, and Check out next commit act on HEAD in the testing state", async () => {
    const calls = await show({});
    for (const label of ["Good", "Bad", "Skip"]) await click(button(label, bar()!));
    await click(button("Check out next commit", bar()!));
    await click(button(STOP, bar()!));
    expect(calls.mark).toEqual(["good", "bad", "skip"]);
    expect(calls.next).toBe(1);
    expect(calls.stop).toBe(1);
  });

  test("Select commit selects the first bad commit; Refresh refreshes the unknown state", async () => {
    const result = STATES.find((x) => x.name === "result")!;
    const calls = await show({ bisect: result.bisect, subject: result.subject! });
    await click(button("Select commit", bar()!));
    expect(calls.select).toEqual([BAD]);
    await rerender({ bisect: STATES.find((x) => x.name === "unknown")!.bisect });
    await click(button("Refresh", bar()!));
    expect(calls.refresh).toBe(1);
  });

  test("with headMarked, Good, Bad, and Skip are unavailable with already-marked, keep focus, and do nothing; Check out next commit stays available", async () => {
    const calls = await show({ bisect: state({ head: GOOD, headMarked: true, rangeCount: 12 }) });
    for (const label of ["Good", "Bad", "Skip"]) {
      const b = button(label, bar()!);
      expect(b.getAttribute("aria-disabled")).toBe("true");
      expect(describedBy(b)).toBe(ALREADY);
      await click(b);
    }
    expect(calls.mark).toEqual([]);
    expect(unavailable("Check out next commit")).toBe(false);
    await keyboardFocus(button("Good", bar()!));
    expect(document.activeElement).toBe(button("Good", bar()!));
    expect(tooltipText()).toBe(ALREADY);
  });

  test("tracked changes make the marks and Check out next commit unavailable with dirty-tree; Stop stays available (spec FR-005)", async () => {
    const calls = await show({ trackedChanges: true });
    for (const label of ["Good", "Bad", "Skip", "Check out next commit"]) {
      expect(unavailable(label)).toBe(true);
      expect(describedBy(button(label, bar()!))).toBe(DIRTY);
      await click(button(label, bar()!));
    }
    expect(calls.mark).toEqual([]);
    expect(calls.next).toBe(0);
    expect(unavailable(STOP)).toBe(false);
  });

  for (const [operationState, reason] of OPERATIONS) {
    test(`${operationState}: every bisect control, Stop included, is unavailable with "${reason}" (spec FR-006)`, async () => {
      const calls = await show({ operationState });
      for (const label of TESTING_CONTROLS) {
        expect(unavailable(label)).toBe(true);
        expect(describedBy(button(label, bar()!))).toBe(reason);
        await click(button(label, bar()!));
      }
      expect(calls.mark).toEqual([]);
      expect(calls.stop).toBe(0);
    });
  }

  test("a running mutation makes every control unavailable with the running reason and marks the region busy (plan.md D6)", async () => {
    for (const s of [STATES.find((x) => x.name === "testing")!, STATES.find((x) => x.name === "result")!, STATES.find((x) => x.name === "unknown")!]) {
      const calls = await show({ bisect: s.bisect, subject: s.subject ?? null, running: true });
      expect(bar()!.getAttribute("aria-busy")).toBe("true");
      expect(text(status())).toBe(s.text);
      for (const label of s.controls) {
        expect(unavailable(label)).toBe(true);
        expect(describedBy(button(label, bar()!))).toBe(RUNNING);
        await click(button(label, bar()!));
      }
      expect(calls).toEqual({ mark: [], next: 0, select: [], refresh: 0, stop: 0 });
      for (const unmount of unmounts.splice(0)) await unmount();
    }
  });

  test("Good, Bad, and Skip show the plan.md D11 tooltips on keyboard focus", async () => {
    await show({});
    for (const [label, tip] of [
      ["Good", "Mark the current commit as good."],
      ["Bad", "Mark the current commit as bad."],
      ["Skip", "Skip the current commit. Git selects another commit."],
    ] as const) {
      await keyboardFocus(button(label, bar()!));
      expect(tooltipText()).toBe(tip);
      await press(document.activeElement!, "Escape");
    }
  });

  test("Stop bisect… is a normal button, not a danger button (plan.md D8, user decision 2026-12-11)", async () => {
    await show({});
    const stop = button(STOP, bar()!);
    expect(stop.classList.contains("danger-button")).toBe(false);
    expect(stop.classList.contains("text-destructive")).toBe(false);
  });
});

describe("loading and announcement (plan.md D6, D11 \"Announcements\", spec FR-041)", () => {
  test("loading keeps the last text, shows the busy mark, and keeps the controls", async () => {
    await show({});
    const before = text(status());
    await rerender({ busy: true });
    expect(text(status())).toBe(before);
    expect(bar()!.getAttribute("aria-busy")).toBe("true");
    const mark = bar()!.querySelector('[role="img"]');
    expect(mark?.getAttribute("aria-label")).toBe(BUSY);
    for (const label of TESTING_CONTROLS) expect(unavailable(label)).toBe(false);
    await rerender({ busy: false });
    expect(bar()!.querySelector('[role="img"]')).toBeNull();
  });

  test("the status region announces the bar text once per state change, and not for a busy mark or an equal state", async () => {
    await show({});
    const live = status();
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => void changes.push(...records));
    observer.observe(live, { childList: true, characterData: true, subtree: true });
    await rerender({ busy: true });
    await rerender({ busy: false, bisect: state({}) });
    changes.push(...observer.takeRecords());
    expect(changes).toEqual([]);
    await rerender({ bisect: state({ rangeCount: 2 }) });
    expect(status()).toBe(live);
    expect(text(live)).toBe(`Bisect: test the current commit ${short(HEAD)}. 1 commit left.`);
    changes.push(...observer.takeRecords());
    observer.disconnect();
    expect(changes.length).toBeGreaterThan(0);
  });

  test("the bar may wrap to two rows and never truncates its text (user decision 2026-12-11, spec FR-041)", async () => {
    await show({ bisect: state({ ancestorsOk: false, mergeBase: SKIP, head: SKIP, rangeCount: 10 }) });
    // shortcut: a DOM test cannot measure rows; the packaged T070 checks one row at 100% and the wrap at 225%.
    expect(bar()!.className).toContain("flex-wrap");
    for (const e of [bar()!, status()]) {
      expect(e.className).not.toContain("truncate");
      expect(e.className).not.toContain("whitespace-nowrap");
    }
  });
});
