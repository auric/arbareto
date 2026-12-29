// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// Feature 020 T022, T025, T028, T034: the Commit tray double of the commit options renderer tests. The caller registers the DOM first.
// The session holds the fixup or squash target (data-model §1). The tray bridge gains the four reads of contract Δ4 to Δ7.
// `arbareto.signoff.v1` holds a JSON array of `worktreeKey` values. The picker is a listbox of `option` rows that show the summary line only. Add Signed-off-by is a `menuitemcheckbox`.
// Unavailable items state their reason through `aria-describedby`. The replace confirmation is an `alertdialog`. Enter on the author field applies the value.

import { act } from "react";
import { ReadCommitIdentityResult, ReadCommitTemplateResult, ReadEarlierMessagesResult, type WorkspaceSnapshot } from "../../src/contracts/envelope";
import { words } from "../../src/contracts/spell-words";
import type { BridgeResponse } from "../../src/frontend/bridge";
import type { DraftStore } from "../../src/frontend/state/draft-store";
import type { Amend, FixupTarget } from "../../src/frontend/state/workbench";
import { commitReviewed, contractChecked, fixtureId } from "./bridge-contract";
import { describedBy, typeInto } from "./commit-fake";
import { button, click, itemLabel, press, settle, text } from "./sync-fake";

export { describedBy, typeInto };

export const KEY = "a".repeat(64);
export const OTHER_KEY = "b".repeat(64);
export const TARGET = { repositoryId: fixtureId(1), repositoryGeneration: 1 };
export const HEAD = { state: "branch", target: "refs/heads/main", oid: "1".repeat(40) } as const;
export const COMMIT_LABEL = "Commit (Ctrl+Enter)";
export const PUSH_LABEL = "Commit and push (Ctrl+Shift+Enter)";

export const ok = (result: unknown): BridgeResponse => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state: "succeeded", result }) as BridgeResponse;
export const failed = (code: string, state = "failed", result?: unknown): BridgeResponse => ({ requestId: crypto.randomUUID(), operationId: crypto.randomUUID(), state, code, ...(result === undefined ? {} : { result }) }) as BridgeResponse;
// The fixtures pass the contract result schemas, so no test answers with an invented form.
export const identity = (result: unknown) => ok(ReadCommitIdentityResult.parse(result));
export const template = (result: unknown) => ok(ReadCommitTemplateResult.parse(result));
export const earlier = (result: Partial<{ state: string; entries: { oid: string; text: string }[]; scanned: number; partial: boolean; excluded: number; keys: string[] }>) =>
  ok(ReadEarlierMessagesResult.parse({ state: "listed", entries: [], scanned: 0, partial: false, excluded: 0, ...result }));

// The author and the committer differ, so each test sees which one the tray uses.
export const AUTHOR = { name: "Lee Sample", email: "lee@example.com", nameKey: "author.name", emailKey: "author.email" };
export const COMMITTER = { name: "Dana Sample", email: "dana@example.com", nameKey: "user.name", emailKey: "user.email" };
export const IDENTITY = { author: AUTHOR, committer: COMMITTER };
export const REPORT = { generation: 1, programs: {}, state: "approved", persistence: "repository", approvalRequired: { reads: false, commit: false, sync: false }, entries: [], hooks: [], trustId: "trust-1" };

/** Without `branch`, the target holds for the branch of `HEAD`. */
export type Fixup = Omit<FixupTarget, "branch"> & { branch?: string };
type Call = { operation: string; args: unknown[]; payload: Record<string, unknown>; resolve(response: BridgeResponse): void; done: boolean };
type Answer = ((payload: Record<string, unknown>) => BridgeResponse | undefined) | undefined;
type Head = WorkspaceSnapshot["head"];
export type TraySetup = {
  worktreeKey?: string;
  head?: Head;
  staged?: number;
  operationState?: string;
  amend?: Amend | null;
  fixup?: Fixup | null;
  /** The draft before the first render. */
  draft?: string;
  /** The stored drafts. The default store is empty. */
  store?: DraftStore;
  /** Answers by operation. A missing entry keeps the call pending. Defaults: `readCommitIdentity` gives `IDENTITY`, `readCommitTemplate` gives `unset`. */
  answers?: Record<string, Answer>;
  spelling?: unknown;
  onPush?: () => void;
};

/** The `session` prop of tray tests that apply no author and insert no template. */
const NO_OPTIONS = { author: { applied: null, field: null }, loaded: null, fixup: null, notice: null, amend: null, checking: null };
export const NO_SESSION = { value: NO_OPTIONS, read: () => NO_OPTIONS, onChange: () => {}, choose: () => () => true };

const unmounts: (() => Promise<void>)[] = [];
/** Unmounts every tray and clears `localStorage`. Call it in `afterEach`. */
export async function unmountTrays() {
  for (const unmount of unmounts.splice(0)) await unmount();
  localStorage.clear();
}

/**
 * Loads the modules of `mountTray` and mounts the tray once. Each test file awaits it at its top level, after `registerDom()`.
 * The first load and the first mount take seconds on a busy computer. Inside the first test, that time counts against the case limit, and a timeout breaks every later case.
 */
export async function loadTray() {
  modules = await loadModules();
  await mountTray();
  await unmountTrays();
}
async function loadModules() {
  const [{ createRoot }, { CommitTray }, { createDrafts }, { createWorkbench }] = await Promise.all([
    import("react-dom/client"),
    import("../../src/frontend/commit/CommitTray"),
    import("../../src/frontend/state/drafts"),
    import("../../src/frontend/state/workbench"),
  ]);
  return { createRoot, CommitTray, createDrafts, createWorkbench };
}
let modules: Awaited<ReturnType<typeof loadModules>> | undefined;

/** Mounts `CommitTray` alone, as `commit-and-push.test.tsx` does. Each bridge call waits unless `answers` answers it. */
export async function mountTray(setup: TraySetup = {}) {
  if (modules === undefined) throw new Error("Await loadTray() at the top level of the test file, after registerDom().");
  const { createRoot, CommitTray, createDrafts, createWorkbench } = modules;
  // T049: the workbench store holds the author override and the loaded template text, as in Workbench.tsx.
  const store = createWorkbench({ bridge: {} as never, target: () => null, mutationEnded: async () => null, refreshHistory: () => {} });
  const calls: Call[] = [];
  const answers: Record<string, Answer> = { readCommitIdentity: () => identity(IDENTITY), readCommitTemplate: () => template({ state: "unset" }), ...setup.answers };
  const bridge = contractChecked(
    new Proxy(
      {},
      {
        get: (_, name) =>
          (...args: unknown[]) =>
            new Promise<BridgeResponse>((resolve) => {
              const operation = String(name);
              const payload = (typeof args[1] === "object" && args[1] !== null ? args[1] : {}) as Record<string, unknown>;
              const call: Call = { operation, args, payload, resolve: (r) => ((call.done = true), resolve(r)), done: false };
              calls.push(call);
              const auto = answers[operation]?.(payload);
              if (auto !== undefined) call.resolve(auto);
            }),
      },
    ),
  );
  const drafts = createDrafts(setup.store ?? { write: async () => "saved", remove: async () => "saved", read: async () => null });
  const worktreeKey = setup.worktreeKey ?? KEY;
  if (setup.draft !== undefined) await drafts.change(worktreeKey, setup.draft);
  const state = { amend: setup.amend ?? null, head: setup.head ?? (HEAD as Head), worktreeKey, operationState: setup.operationState ?? "normal" };
  if (setup.amend) store.setCommitView(worktreeKey, { amend: setup.amend });
  if (setup.fixup) store.setCommitView(worktreeKey, { fixup: { branch: HEAD.target, ...setup.fixup } });
  const pushes: number[] = [];
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  // As in Workbench.tsx, `amend.onChange` belongs to the worktree of its render.
  const amendOf = (key: string) => ({ value: state.amend, onChange: (next: Amend | null) => (key === state.worktreeKey && (state.amend = next), store.setCommitView(key, { amend: next }), draw()) });
  const props = () => ({
    bridge,
    target: TARGET,
    snapshotId: fixtureId(0x301),
    worktreeKey: state.worktreeKey,
    drafts,
    head: state.head,
    staged: setup.staged ?? 1,
    status: null,
    operationState: state.operationState,
    requestTrust: async () => true,
    onPush: setup.onPush ?? (() => void pushes.push(1)),
    amend: amendOf(state.worktreeKey),
    session: { value: store.commitView(state.worktreeKey), onChange: (key: string, patch: object) => (store.setCommitView(key, patch), draw()), read: store.commitView, choose: store.choose },
    ...(setup.spelling === undefined ? {} : { spelling: setup.spelling }),
  });
  const draw = () => root.render(<CommitTray {...(props() as unknown as Parameters<typeof CommitTray>[0])} />);
  await act(async () => draw());
  await settle();
  unmounts.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const field = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Commit message"]')!;
  /** Resolves the oldest open call of `operation`. */
  const reply = async (operation: string, response: BridgeResponse) => {
    const call = calls.find((c) => c.operation === operation && !c.done);
    if (call === undefined) throw new Error(`no open ${operation} call; calls: ${calls.map((c) => c.operation).join(" | ")}`);
    await act(async () => call.resolve(response));
    await settle();
  };
  const set = async (fields: Partial<typeof state>) => {
    Object.assign(state, fields);
    await act(async () => draw());
    await settle();
  };
  const callsOf = (operation: string) => calls.filter((c) => c.operation === operation);
  const target = (key = state.worktreeKey) => store.commitView(key).fixup;
  const setTarget = (fixup: Fixup) => (store.setCommitView(state.worktreeKey, { fixup: { branch: HEAD.target, ...fixup } }), set({}));
  return { host, calls, callsOf, reply, set, state, target, setTarget, drafts, field, pushes };
}
export type Tray = Awaited<ReturnType<typeof mountTray>>;

/** A draft store in memory that outlives a tray, as IndexedDB outlives the app. A test can replace `read`. */
export function memoryStore(message?: string) {
  const records = new Map(message === undefined ? [] : [[KEY, { worktreeKey: KEY, message, draftRevision: 1, writtenAt: 1 }]]);
  const store: DraftStore = {
    async write(worktreeKey, text, draftRevision) {
      if (/^[ \t\n\r]*$/.test(text)) records.delete(worktreeKey);
      else records.set(worktreeKey, { worktreeKey, message: text, draftRevision, writtenAt: 1 });
      return "saved";
    },
    async remove(worktreeKey, revision) {
      if (revision === undefined || records.get(worktreeKey)?.draftRevision === revision) records.delete(worktreeKey);
      return "saved";
    },
    read: async (worktreeKey) => records.get(worktreeKey) ?? null,
  };
  return Object.assign(store, { records });
}

/** The draft text of `key`, or the empty string. */
export const draftText = (t: Tray, key = KEY) => t.drafts.draft(key)?.text ?? "";

/** True when a click on the control starts nothing: it is disabled, or it is focusable while disabled. */
export const unavailable = (element: Element) => element.hasAttribute("disabled") || element.getAttribute("aria-disabled") === "true";

/** An open menu item of any item role by its label without its reason. */
export function optionItem(label: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"]')].filter((e) => itemLabel(e) === label);
  if (found.length !== 1) throw new Error(`expected one menu item "${label}", found ${found.length}`);
  return found[0]!;
}
export const openMenu = (t: Tray) => click(button("Commit options", t.host));
/** Escape on the focused element, then on a menu that stays open, with the house `press` (keydown and keyup with `keyCode`). */
export async function closeMenus() {
  await press(document.activeElement ?? document.body, "Escape");
  const menu = document.querySelector('[role="menu"]');
  if (menu !== null) await press(menu, "Escape");
}

export const alertDialog = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
export const commitReason = (t: Tray) => describedBy(button(COMMIT_LABEL, t.host));

/** Runs Commit up to the `commit` response. */
export async function commitWith(t: Tray, response: BridgeResponse, label = COMMIT_LABEL, head: object = HEAD) {
  await click(button(label, t.host));
  await t.reply("readTrust", ok(REPORT));
  await t.reply("reviewCommit", ok({ ...commitReviewed(fixtureId(0x106)), head }));
  await t.reply("commit", response);
}

/** A 006 `Spelling` double: the engine marks the listed words with the 006 word split (`words`, contract spell-words.ts). The 006 tests cover the real engine. */
export function spellingDouble(misspelt: readonly string[]) {
  const listeners = new Set<() => void>();
  let view = { text: "", marks: [] as ReturnType<typeof words>, composing: false, limited: false };
  const engine = {
    subscribe: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)),
    view: () => view,
    show: () => {},
    setComposing: () => {},
    suggest: async () => [],
    setText: (value: string) => {
      view = { ...view, text: value, marks: words(value).filter((w) => misspelt.includes(w.raw)) };
      for (const listener of listeners) listener();
    },
  };
  const store = { subscribe: () => () => {}, state: () => null, ignore: () => {}, add: () => {} };
  return { engine, store };
}
export const spellMarks = (t: Tray) => [...t.host.querySelectorAll('[data-slot="spell-mark"]')].map((e) => e.textContent);

export { button, click, settle, text };
