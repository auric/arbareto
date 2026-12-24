// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 015 T059: the `readStashes` trigger (plan.md D3), the list after a failed read (decisions gap 6), the push selector (plan.md D4, D11), and plan.md O-5.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { WorkspaceSnapshot } from "../../src/contracts/envelope";
import type { BridgeResponse } from "../../src/frontend/bridge";
import { createRequests } from "../../src/frontend/state/requests";
import { registerDom } from "../dom";
import { printOrigin } from "../origin";
import { fixtureId } from "./bridge-contract";
import { TOKEN } from "./commit-menu-fake";
import { statusBar } from "./commit-fake";
import { stubLayout } from "./history-fake";
import { answer, button, click, createWorld, mountWorkbench, press, settle, succeeded, text, unmountAll, type World, warmWorkbench } from "./sync-fake";

printOrigin("../../src/frontend/state/requests.ts", import.meta.dir);
printOrigin("../../src/frontend/stash/StashPanel.tsx", import.meta.dir);
printOrigin("../../src/frontend/app/Workbench.tsx", import.meta.dir);
registerDom();
const workbench = await import("../../src/frontend/app/Workbench");
await warmWorkbench(workbench);

let restoreLayout: () => void = () => {};
beforeAll(() => void (restoreLayout = stubLayout(800)));
afterAll(() => restoreLayout());
afterEach(async () => {
  await unmountAll();
});

const REPOSITORY = crypto.randomUUID();
const VIEWS = { working: fixtureId(0x1501), staged: fixtureId(0x1502), untracked: fixtureId(0x1503) };
const W0 = "e0e0e0e0e0e0".padEnd(40, "5");
const W1 = "f0f0f0f0f0f0".padEnd(40, "8");
const NEW = "c41d7a2e9f03".padEnd(40, "4");
const PARENT = "a".repeat(40);
const author = { name: "A", email: "a@example.invalid" };
const entry = (oid: string, position: number) => ({ oid, position, selector: `stash@{${position}}`, message: `Entry ${position}`, invalidUtf8: false, time: 1_700_000_000, parents: [PARENT, PARENT], author });
const list = (...oids: string[]) => ({ entries: oids.map((oid, i) => entry(oid, i)), complete: true, views: VIEWS });
const reply = (state: string, result: unknown, code?: string) => ({ requestId: "r", state, ...(code === undefined ? {} : { code }), result }) as BridgeResponse;
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

// ---- The request store alone ----

type Call = { operation: string; resolve(response: BridgeResponse): void };
function store() {
  const calls: Call[] = [];
  const record = (operation: string) => new Promise<BridgeResponse>((resolve) => calls.push({ operation, resolve }));
  const requests = createRequests({
    bridge: {
      restoreWorkspace: () => record("restoreWorkspace"),
      readWorkspace: () => record("readWorkspace"),
      readEntries: () => record("readEntries"),
      readRefs: () => record("readRefs"),
      readStashes: () => record("readStashes"),
      readBisect: () => record("readBisect"),
      readComparison: () => record("readComparison"),
      cancel: () => record("cancel"),
    },
    clock: { setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {} },
    focus: { hasFocus: () => false, subscribe: () => () => {} },
  });
  const of = (operation: string) => calls.filter((c) => c.operation === operation);
  async function resolve(call: Call | undefined, response: BridgeResponse) {
    if (call === undefined) throw new Error("no call");
    call.resolve(response);
    await flush();
  }
  requests.open({ repositoryId: REPOSITORY, generation: 1, worktreeKey: "e".repeat(64) });
  return { requests, of, resolve };
}
const snapshot = { generation: 1, snapshotId: crypto.randomUUID(), readKind: "full", head: { state: "branch", target: "refs/heads/main", oid: PARENT }, location: { kind: "native" }, recoveryState: "ready", cursor: null, entries: [] } as unknown as WorkspaceSnapshot;
const refs = (stash: boolean) => ({
  generation: 1,
  refs: stash ? [{ kind: "stash", name: "stash", invalidUtf8: false, objectId: W0, objectType: "commit", peeledId: null, peeledType: null, symref: null, upstream: null, upstreamPresent: false, commitId: W0 }] : [],
  refsDigest: "d".repeat(64),
  current: null,
  completeness: { state: "complete" },
});
/** Opens, answers the open `readStashes` with `open`, and answers the first full read. Returns the `readRefs` call. */
async function opened(open: BridgeResponse) {
  const s = store();
  expect(s.of("readStashes")).toHaveLength(1);
  await s.resolve(s.of("readStashes")[0], open);
  await s.resolve(s.of("readWorkspace")[0], reply("succeeded", snapshot));
  expect(s.of("readRefs")).toHaveLength(1);
  return s;
}

describe("readStashes trigger (plan.md D3)", () => {
  test("a repository open starts readStashes", () => {
    const s = store();
    expect(s.of("readStashes")).toHaveLength(1);
  });

  test("a readRefs result with refs/stash starts readStashes", async () => {
    const s = await opened(reply("succeeded", list()));
    await s.resolve(s.of("readRefs")[0], reply("succeeded", refs(true)));
    expect(s.of("readStashes")).toHaveLength(2);
  });

  test("a readRefs result without refs/stash after a non-empty list starts readStashes; after an empty list it starts none", async () => {
    const full = await opened(reply("succeeded", list(W0)));
    await full.resolve(full.of("readRefs")[0], reply("succeeded", refs(false)));
    expect(full.of("readStashes")).toHaveLength(2);
    const empty = await opened(reply("succeeded", list()));
    await empty.resolve(empty.of("readRefs")[0], reply("succeeded", refs(false)));
    expect(empty.of("readStashes")).toHaveLength(1);
  });

  test("a readRefs result without refs/stash starts readStashes while no list has loaded; after the empty list it starts none", async () => {
    const s = await opened(reply("failed", undefined, "TRUST_REQUIRED"));
    await s.resolve(s.of("readRefs")[0], reply("succeeded", refs(false)));
    expect(s.of("readStashes")).toHaveLength(2);
    await s.resolve(s.of("readStashes")[1], reply("succeeded", list()));
    expect(s.requests.state().stashes?.entries).toEqual([]);
    s.requests.refresh();
    await s.resolve(s.of("readWorkspace")[1], reply("succeeded", { ...snapshot, snapshotId: crypto.randomUUID() }));
    await s.resolve(s.of("readRefs")[1], reply("succeeded", refs(false)));
    expect(s.of("readStashes")).toHaveLength(2);
  });

  test("a newer read supersedes an older one: the older response shows nothing, also when it ends last", async () => {
    const s = await opened(reply("succeeded", list(W0)));
    s.requests.refresh();
    await s.resolve(s.of("readRefs")[0], reply("succeeded", refs(true)));
    await s.resolve(s.of("readWorkspace")[1], reply("succeeded", { ...snapshot, snapshotId: crypto.randomUUID() }));
    await s.resolve(s.of("readRefs")[1], reply("succeeded", refs(true)));
    expect(s.of("readStashes")).toHaveLength(3);
    await s.resolve(s.of("readStashes")[2], reply("succeeded", list(W1)));
    await s.resolve(s.of("readStashes")[1], reply("succeeded", list(NEW)));
    expect(s.requests.state().stashes?.entries.map((e) => e.oid)).toEqual([W1]);
  });
});

// Tasks.md T127, plan.md budget B7: `followed` ends after the stash reply of the newest refs read.
describe("the `followed` wait of a Refresh (budget B7)", () => {
  const next = () => reply("succeeded", { ...snapshot, snapshotId: crypto.randomUUID() });
  /** A Refresh whose refs read is pending. `ended` tells whether `followed` resolved. */
  async function waiting() {
    const s = await opened(reply("succeeded", list(W0)));
    const wait = { ended: false };
    void s.requests.refresh().followed.then(() => (wait.ended = true));
    await s.resolve(s.of("readWorkspace")[1], next());
    expect(s.of("readRefs")).toHaveLength(2);
    return { ...s, wait };
  }

  for (const order of ["first", "last"] as const) {
    test(`a newer refs read takes the wait; the reply of the older read comes ${order}`, async () => {
      const s = await waiting();
      s.requests.refresh();
      await s.resolve(s.of("readWorkspace")[2], next());
      expect(s.of("readRefs")).toHaveLength(3);
      const older = () => s.resolve(s.of("readRefs")[1], reply("canceled", undefined));
      if (order === "first") await older();
      expect(s.wait.ended).toBe(false);
      await s.resolve(s.of("readRefs")[2], reply("succeeded", refs(true)));
      if (order === "last") await older();
      expect(s.of("readStashes")).toHaveLength(2);
      expect(s.wait.ended).toBe(false);
      await s.resolve(s.of("readStashes")[1], reply("succeeded", list(W1)));
      expect(s.wait.ended).toBe(true);
    });
  }

  test("a failed newest refs read ends the wait", async () => {
    const s = await waiting();
    s.requests.refresh();
    await s.resolve(s.of("readWorkspace")[2], next());
    await s.resolve(s.of("readRefs")[1], reply("canceled", undefined));
    await s.resolve(s.of("readRefs")[2], reply("failed", undefined, "GIT_FAILED"));
    expect(s.wait.ended).toBe(true);
  });

  test("a repository open does not take the wait: the reply of the old read ends it", async () => {
    const s = await waiting();
    s.requests.open({ repositoryId: crypto.randomUUID(), generation: 1, worktreeKey: "f".repeat(64) });
    await s.resolve(s.of("readWorkspace")[2], next());
    expect(s.of("readRefs")).toHaveLength(3);
    expect(s.wait.ended).toBe(false);
    // The refs read of the new repository stays pending.
    await s.resolve(s.of("readRefs")[1], reply("canceled", undefined));
    expect(s.wait.ended).toBe(true);
  });
});

describe("a failed readStashes (decisions gap 6)", () => {
  test("a failed, limited, or canceled read keeps the last list", async () => {
    const s = await opened(reply("succeeded", list(W0)));
    const shown = s.requests.state().stashes;
    for (const [k, response] of [reply("failed", undefined, "GIT_FAILED"), reply("limited", { reason: "STASH_LISTING_BYTES" }, "OUTPUT_LIMIT"), reply("canceled", undefined)].entries()) {
      await s.resolve(s.of("readRefs")[k], reply("succeeded", refs(true)));
      await s.resolve(s.of("readStashes").at(-1), response);
      expect(s.requests.state().stashes).toBe(shown);
      s.requests.refresh();
      await s.resolve(s.of("readWorkspace").at(-1), reply("succeeded", { ...snapshot, snapshotId: crypto.randomUUID() }));
    }
  });

  test("without a list, the failure holds the OUTPUT_LIMIT reason or the code; a canceled read sets none, and a later list clears it", async () => {
    const limited = await opened(reply("limited", { reason: "STASH_LISTING_BYTES" }, "OUTPUT_LIMIT"));
    expect([limited.requests.state().stashes, limited.requests.state().stashesFailure]).toEqual([null, "STASH_LISTING_BYTES"]);
    await limited.resolve(limited.of("readRefs")[0], reply("succeeded", refs(true)));
    await limited.resolve(limited.of("readStashes")[1], reply("succeeded", list(W0)));
    expect(limited.requests.state().stashesFailure).toBeNull();
    const failed = await opened(reply("failed", undefined, "GIT_FAILED"));
    expect(failed.requests.state().stashesFailure).toBe("GIT_FAILED");
    const canceled = await opened(reply("canceled", undefined));
    expect(canceled.requests.state().stashesFailure).toBeNull();
  });
});

describe("service restart (contract §8 \"Service restart\"; plan.md D3)", () => {
  test("a restart clears the list, so a refused open read of another worktree reads again after readRefs", async () => {
    const s = await opened(reply("succeeded", list()));
    s.requests.serviceSession();
    expect(s.requests.state().stashes).toBeNull();
    await s.resolve(s.of("restoreWorkspace")[0], reply("succeeded", { repositoryId: crypto.randomUUID(), generation: 1, worktreeKey: "f".repeat(64) }));
    expect(s.of("readStashes")).toHaveLength(2);
    await s.resolve(s.of("readStashes")[1], reply("failed", undefined, "TRUST_REQUIRED"));
    await s.resolve(s.of("readWorkspace").at(-1), reply("succeeded", snapshot));
    await s.resolve(s.of("readRefs").at(-1), reply("succeeded", refs(false)));
    expect(s.of("readStashes")).toHaveLength(3);
  });
});

// ---- The Workbench (plan.md D4, D11, O-5) ----

const STASHED = `Stashed as stash@{0} (${NEW.slice(0, 12)}).`;
const COMPLETED = "Stash changes completed";

/** Mounts with the stash list `oids`, opens the Stash panel, and runs Stash. The run stays pending. */
async function pushed(world: World, shown: { oids: string[] }) {
  world.answers.readStashes = () => succeeded(list(...shown.oids));
  const double = await mountWorkbench(workbench, world);
  await click(button("Stash changes"));
  const review = (action = "stash-push") => succeeded({ action, plan: { submodules: false, ignoredReplaced: 0 }, workbenchToken: TOKEN });
  await answer(double.pending("reviewWorkbench"), review());
  // Plan.md D10 0.1.8 flow (T117): the press sends the run with the shown token and no review.
  await click(button("Stash (Ctrl+Enter)"));
  if (double.pending("runWorkbench") === undefined) throw new Error("no runWorkbench call");
  return double;
}
const runResult = (selector: string | null = "stash@{0}") => succeeded({ action: "stash-push", created: NEW, selector, workingUnchanged: true, remaining: { submodules: 0 } });

describe("Stash outcome selector (plan.md D4, D11; 0.1.8, user decision 2026-12-11)", () => {
  test("the selector of the run result names the new entry in the status line, also when the readStashes after the run fails", async () => {
    const world = createWorld();
    const double = await pushed(world, { oids: [W0] });
    world.answers.readStashes = () => ({ requestId: "r", operationId: fixtureId(0x15fe), state: "failed", code: "GIT_FAILED" });
    await answer(double.pending("runWorkbench"), runResult());
    await settle();
    expect(statusBar()).toContain(STASHED);
  });

  test("a run result without a selector keeps the completed line, also when the list holds the new entry", async () => {
    const world = createWorld();
    const shown = { oids: [W0] };
    const double = await pushed(world, shown);
    shown.oids = [NEW, W0];
    await answer(double.pending("runWorkbench"), runResult(null));
    await settle();
    expect(statusBar()).toContain(COMPLETED);
    expect(statusBar()).not.toContain("Stashed as");
  });
});

describe("an open read refused before the trust approval (plan.md D3)", () => {
  test("a readRefs result without refs/stash reads again, and the group shows the empty text", async () => {
    const world = createWorld();
    let sent = 0;
    world.answers.readStashes = () => (++sent === 1 ? { requestId: "r", operationId: fixtureId(0x15fd), state: "failed", code: "TRUST_REQUIRED" } : succeeded(list()));
    const double = await mountWorkbench(workbench, world);
    await settle();
    // The constrained profile shows the references only after this toggle (pattern `stash-ui.test.tsx`).
    const toggle = document.querySelector<HTMLElement>('button[aria-label="Show references"]');
    if (toggle !== null && toggle.getAttribute("aria-expanded") !== "true") await click(toggle);
    expect(double.count("readRefs")).toBeGreaterThan(0);
    expect(double.count("readStashes")).toBeGreaterThan(1);
    expect(text()).toContain("No stash entries");
  });
});

describe("plan.md O-5", () => {
  test("after an in-app stash outcome, History opens again and shows no References changed notice", async () => {
    const world = createWorld();
    const shown = { oids: [W0] };
    const double = await pushed(world, shown);
    const opens = double.count("openHistory");
    // The push moves refs/stash, so the refs digest changes.
    world.refsDigest = "e".repeat(64);
    shown.oids = [NEW, W0];
    await answer(double.pending("runWorkbench"), runResult());
    await settle();
    expect(double.count("openHistory")).toBe(opens + 1);
    expect(double.count("readRefs")).toBeGreaterThan(1);
    expect(text()).not.toContain("References changed.");
  });
});

// UX20c (user decision 2026-12-22): the panel returns to the view from which it was opened.
describe("the view after the Stash panel closes", () => {
  const nav = () => document.querySelector('header nav[aria-label="Views"]')!;
  const shown = () => [...document.querySelectorAll<HTMLElement>("[data-view]")].filter((v) => !v.closest("[hidden]")).map((v) => v.dataset.view);
  const opened = async (view: "Commit" | "History") => {
    const world = createWorld();
    world.answers.readStashes = () => succeeded(list());
    const double = await mountWorkbench(workbench, world);
    const history = shown();
    if (view === "Commit") await click(button("Commit", nav()));
    return { double, before: shown(), history };
  };
  const open = async (view: "Commit" | "History") => {
    const o = await opened(view);
    await click(button("Stash changes"));
    return o;
  };

  test.each([["Commit", "Close"], ["Commit", "Escape"], ["History", "Close"], ["History", "Escape"]] as const)("from %s, %s returns to that view and focuses the opener", async (view, close) => {
    const { before } = await open(view);
    if (close === "Close") await click(button("Close stash panel"));
    else await press(button("Close stash panel"), "Escape");
    expect(shown()).toEqual(before);
    expect(document.activeElement === button("Stash changes")).toBe(true);
  });

  test("a second Stash press keeps the first view", async () => {
    const { before } = await open("Commit");
    await click(button("Stash changes"));
    await click(button("Close stash panel"));
    expect(shown()).toEqual(before);
  });

  test("from a Settings page, Close returns to that page, and Settings then returns to Commit", async () => {
    const { before } = await opened("Commit");
    const item = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((e) => text(e).startsWith(label))!;
    await click(item("Repository"));
    await click(item("Settings…"));
    await settle();
    const tab = () => text(document.querySelector('[data-view="settings"] [role="tab"][aria-selected="true"]')!);
    const start = tab();
    await click([...document.querySelectorAll<HTMLElement>('[data-view="settings"] [role="tab"]')].find((t) => text(t) === "SSH")!);
    expect(start === "SSH").toBe(false);
    await click(button("Stash changes"));
    expect(document.querySelector('[data-view="settings"]') === null).toBe(true);
    await click(button("Close stash panel"));
    expect(tab()).toBe("SSH");
    await click(button("Close settings"));
    expect(shown()).toEqual(before);
  });

  test("a view that the user chose while the panel is open stays after Close", async () => {
    const { history } = await opened("Commit");
    await click(button("Stash changes"));
    await click(button("Commit", nav()));
    await click(button("History", nav()));
    await click(button("Close stash panel"));
    expect(shown()).toEqual(history);
  });

  test("a finished stash returns to the Commit view", async () => {
    const { double, before } = await open("Commit");
    await answer(double.pending("reviewWorkbench"), succeeded({ action: "stash-push", plan: { submodules: false, ignoredReplaced: 0 }, workbenchToken: TOKEN }));
    await click(button("Stash (Ctrl+Enter)"));
    await answer(double.pending("runWorkbench"), runResult());
    expect(shown()).toEqual(before);
  });
});
