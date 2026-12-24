// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Alert02Icon, Copy01Icon, Delete02Icon, Download04Icon, GitBranchIcon, Upload04Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { branchNameRefusal } from "../../contracts/branch-name";
import { useCopy } from "../app/RepositoryStates";
import type { BridgeResponse, createBridge, OnProgress } from "../bridge";
import { refusalText as fallbackText } from "../branches/texts";
import type { ActionGroup, ActionItem } from "../components/action-menu";
import { ConfirmPopover } from "../components/confirm-popover";
import { Button } from "../components/ui/button";
import { AlertConfirm } from "../changes/RevertConfirm";
import { RowMenu } from "../history/CommitActions";
import { EXPIRED } from "../history/commit-texts";
import { TEXTS as INTEGRATE } from "../integrate/texts";
import { KEYS } from "../keyboard/shortcuts";
import { isObject } from "../lib/utils";
import { shortRef } from "../refs/ReferencesSidebar";
import type { Workbench } from "../state/workbench";
import { trackOperation, type StatusOperation } from "../status/OperationStatus";
import { reviewHere, WORKBENCH_TRUST, type AskTrust } from "../trust/ask";
import { UNCHECKED } from "../sync/conflict-texts";
import { stashOutcome, withLock, type StashAction, type StashOutcome, type StashRunFacts } from "./outcome";
import type { StashEntry, StashList } from "./StashesGroup";
import { APPLY, BRANCH, DROP, MENU, OUTCOME, REFUSAL, RUN_TEXTS } from "./texts";

// Feature 015 spec FR-004 to FR-006, FR-014 to FR-025, FR-034, plan.md D6 to D8, D10 (row menu, Apply and Pop, Create branch, Drop, Outcomes), M3, M6, M8, M10; data-model §5 to §9.

type Bridge = ReturnType<typeof createBridge>;
type Target = { repositoryId: string; repositoryGeneration: number };
type Payload = Parameters<Bridge["reviewWorkbench"]>[1];
export type InTheWay = { paths: string[]; more: number };
/** The reviewed plan (data-model §6). The title, the entry line, and the outcome texts read `selector` and `message`. */
type Plan = { selector: string; message: string; localChanges: boolean; start: string | undefined; ignoredReplaced: number; laterUnchecked: boolean };

type Overlay =
  | { kind: "apply"; pop: boolean; entry: StashEntry; anchor: Element | null; restoreIndex: boolean; token: string | null; plan: Plan | null; refusal: string | null; staged: boolean; inTheWay: InTheWay | null }
  // Plan.md D10 0.1.8 flow: `refusal` is the open review slot, `nameRefusal` the name slot, and `failure` a refused run.
  | { kind: "branch"; entry: StashEntry; anchor: Element | null; name: string; token: string | null; plan: Plan | null; refusal: string | null; detail: boolean; inTheWay: InTheWay | null; nameRefusal: string | null; failure: string | null; pending: boolean }
  | { kind: "drop"; entry: StashEntry; anchor: Element | null; token: string; plan: Plan };

export type StashActionsOptions = {
  bridge: Pick<Bridge, "reviewWorkbench" | "runWorkbench">;
  target(): Target | null;
  repositoryId: string | null;
  /** The last `readStashes` result (data-model §10). */
  list: StashList | null;
  /** The reason that blocks every mutation, or null. */
  blockedReason: string | null;
  /** `blockedReason` is the running or the reconcile reason. It then shows only in the tooltip and the accessible description. */
  blockedRunning: boolean;
  onOperation(op: StatusOperation): void;
  onNotice(node: ReactNode): void;
  workbench: Pick<Workbench, "ended">;
  askTrust?: AskTrust;
};

function reviewedOf(response: BridgeResponse): { plan: Plan; token: string } | null {
  const r = isObject(response.result) ? response.result : {};
  const p = isObject(r.plan) ? r.plan : {};
  if (response.state !== "succeeded" || typeof r.workbenchToken !== "string" || typeof p.selector !== "string" || typeof p.message !== "string") return null;
  return { token: r.workbenchToken, plan: { selector: p.selector, message: p.message, localChanges: p.localChanges === true, start: typeof p.start === "string" ? p.start : undefined, ignoredReplaced: typeof p.ignoredReplaced === "number" ? p.ignoredReplaced : 0, laterUnchecked: p.laterUnchecked === true } };
}
export const inTheWayOf = (response: BridgeResponse): InTheWay | null => {
  const r = isObject(response.result) ? response.result : {};
  return response.code === "UNTRACKED_IN_WAY" && Array.isArray(r.paths) ? { paths: r.paths.filter((p): p is string => typeof p === "string"), more: typeof r.more === "number" ? r.more : 0 } : null;
};
const stashLike = (entry: StashEntry) => entry.parents.length >= 2;
const shortId = (oid: string) => oid.slice(0, 12);

/** The refusal text of a stash review (plan.md "Texts", D16 reuse). Null for a code with no approved text: the caller then shows the coded form. */
function refusalOf(response: BridgeResponse, name = ""): string | null {
  const r = isObject(response.result) ? response.result : {};
  const reason = typeof r.reason === "string" ? r.reason : null;
  switch (response.code) {
    case "TRUST_REQUIRED":
    case "TRUST_CHANGED":
      return INTEGRATE.trust;
    case "OPERATION_IN_PROGRESS":
      return MENU.operationInProgress;
    case "CONFLICTED":
      return typeof r.unmerged === "number" ? APPLY.conflicted(r.unmerged) : null;
    case "UNKNOWN_TARGET":
      return reason === "absent" ? APPLY.absent : reason === "missing-object" ? APPLY["missing-object"] : null;
    case "STALE_REVIEW":
      return reason === "stash-changed" ? REFUSAL["stash-changed"] : null;
    case "WORKBENCH_UNAVAILABLE":
      switch (reason) {
        case "not-stash-like":
          return APPLY["not-stash-like"];
        case "stash-duplicate":
          return REFUSAL["stash-duplicate"];
        case "limit":
          return REFUSAL.limit;
        case "path":
          return `${REFUSAL.path} ${REFUSAL.nothingChanged}`;
        case "local-changes":
          return BRANCH["local-changes"];
        case "dirty-tree":
          return APPLY["dirty-tree"];
        case "name-exists":
          return BRANCH["name-exists"](name);
        case "invalid-name":
          return BRANCH["invalid-name"];
        case "reserved-name":
          return BRANCH["reserved-name"];
      }
  }
  return null;
}
// A refusal with no approved stash text takes the 004 code form.
const refusalText = (response: BridgeResponse, action: keyof typeof RUN_TEXTS, name = "") => refusalOf(response, name) ?? withLock(response, fallbackText(response, name, ["stash", RUN_TEXTS[action][0]]));

// Plan.md D10 0.1.8 flow (T117, T118). Terminal states that keep the panel or the popover open.
export const REFUSED_STATES: readonly string[] = ["rejected", "failed", "canceled"];
// The codes of the one fallback, with state `rejected` or `failed` (user decision 2026-12-11).
const FALLBACK_CODES: readonly string[] = ["APPROVAL_EXPIRED", "UNKNOWN_TARGET", "STALE_REVIEW"];
export const fallbackOf = (response: BridgeResponse) => FALLBACK_CODES.includes(response.code ?? "") && (response.state === "rejected" || response.state === "failed");
// Contract Δ3 "Run input" rule 6: with a carried field, these WORKBENCH_UNAVAILABLE reasons come from the field alone.
const INPUT_REASONS: readonly string[] = ["message-size", "invalid-name", "reserved-name", "name-exists"];
export function inputRefusalOf(response: BridgeResponse): string | null {
  const r = isObject(response.result) ? response.result : {};
  return response.code === "WORKBENCH_UNAVAILABLE" && typeof r.reason === "string" && INPUT_REASONS.includes(r.reason) ? r.reason : null;
}
/** The existing expired and stale texts of a refused run. A run gives UNKNOWN_TARGET only for its token (004 contract Δ2). */
export function runRefusalOf(response: BridgeResponse, name: string): string | null {
  if (response.code === "APPROVAL_EXPIRED" || response.code === "UNKNOWN_TARGET") return EXPIRED(name);
  return response.code === "STALE_REVIEW" ? REFUSAL["stash-changed"] : null;
}
/** The popover and status bar text of a refused Create branch run. `name-exists` names the ref of the result. */
function branchRunText(response: BridgeResponse, name: string): string {
  const r = isObject(response.result) ? response.result : {};
  if (inputRefusalOf(response) === "name-exists" && typeof r.ref === "string") return BRANCH["name-exists"](shortRef(r.ref));
  return runRefusalOf(response, RUN_TEXTS["stash-branch"][0]) ?? refusalText(response, "stash-branch", name);
}
/** The F6 run options: the run with its fallback, the first step phase, the close rule, and the text of a refused run. */
type RunFlow = { send(onProgress: OnProgress): Promise<BridgeResponse>; phase: string; close(): void; refused(response: BridgeResponse): string };

/** The row menu, the popovers, the Drop dialog, and the outcomes of the stash actions. */
export function useStashActions({ bridge, target, repositoryId, list, blockedReason, blockedRunning, onOperation, onNotice, workbench, askTrust }: StashActionsOptions) {
  const [menu, setMenu] = useState<{ entry: StashEntry; anchor: Element; byKey: boolean } | null>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const seq = useRef(0);
  const busy = useRef(false);
  const dropSeq = useRef(0);
  // True when the selected item opens an overlay that takes the focus. The menu then returns no focus to the list.
  const handoff = useRef(false);
  const [shownFor, setShownFor] = useState(repositoryId);
  if (shownFor !== repositoryId) {
    setShownFor(repositoryId);
    seq.current++;
    dropSeq.current++;
    setMenu(null);
    setOverlay(null);
  }
  const entries = list !== null && "entries" in list ? list.entries : [];

  // Latest wins: a newer review, an opened or closed overlay, or another repository drops the pending response.
  async function reviewLatest(payload: Payload, apply: (response: BridgeResponse) => void): Promise<boolean> {
    if (target() === null) return false;
    const mine = ++seq.current;
    const response = await reviewHere(target, (t) => bridge.reviewWorkbench(t, payload), WORKBENCH_TRUST[payload.action], askTrust, () => mine === seq.current);
    if (response === null || mine !== seq.current || target() === null) return false;
    apply(response);
    return true;
  }
  const show = (next: Overlay | null) => {
    seq.current++;
    setOverlay(next);
  };
  const close = () => show(null);

  async function run(token: string, action: Exclude<StashAction, "stash-push">, facts: StashRunFacts, entry: StashEntry, flow?: RunFlow): Promise<BridgeResponse | null> {
    const t = target();
    if (t === null || busy.current) return null;
    busy.current = true;
    try {
      onNotice(null);
      const texts = RUN_TEXTS[action];
      const name = texts[0];
      let shown: StashOutcome | null = null;
      const response = await trackOperation(
        "runWorkbench",
        undefined,
        (onProgress) => (flow === undefined ? bridge.runWorkbench({ repositoryId: t.repositoryId }, { workbenchToken: token, start: true }, onProgress) : flow.send(onProgress)),
        (op) => {
          // Close rule: the first progress event of the first step phase, or a terminal state other than a refusal.
          if (flow !== undefined && op.progress?.phase === flow.phase) flow.close();
          if (op.response === null) return onOperation({ ...op, texts, ...(op.progress?.state === "reconciling" ? { running: OUTCOME.reconciling } : {}) });
          const refused = REFUSED_STATES.includes(op.response.state);
          if (flow !== undefined && !refused) flow.close();
          if (op.response.code === "APPROVAL_EXPIRED") return onOperation({ ...op, texts, outcome: EXPIRED(name) });
          shown = stashOutcome(action, op.response, facts);
          const outcome = shown.outcome ?? (flow !== undefined && refused ? flow.refused(op.response) : undefined);
          onOperation({ ...op, texts, ...(outcome === undefined ? {} : { outcome }), ...(shown.lines.length === 0 ? {} : { lines: shown.lines, opens: true }) });
        },
      );
      workbench.ended("runWorkbench", response);
      const s = shown as StashOutcome | null;
      if (s !== null && (s.commands.length > 0 || s.retry)) {
        onNotice(<OutcomeControls outcome={s} onRetry={() => startApply(entry, action === "stash-pop", null, false)} />);
      }
      return response;
    } finally {
      busy.current = false;
    }
  }

  // ---- Apply and Pop (plan.md D6, D10, FR-015, FR-019) ----

  function reviewApply(entry: StashEntry, pop: boolean, restoreIndex: boolean) {
    void reviewLatest({ action: pop ? "stash-pop" : "stash-apply", stash: entry.oid, restoreIndex }, (response) => {
      const reviewed = reviewedOf(response);
      const inTheWay = inTheWayOf(response);
      const staged = response.code === "WORKBENCH_UNAVAILABLE" && isObject(response.result) && response.result.reason === "staged-changes";
      // The popover title shows the list selector until a plan returns, so the refusal names the same selector.
      const refusal = inTheWay !== null ? APPLY.inTheWaySummary : staged ? APPLY["staged-changes"](entry.selector) : refusalText(response, pop ? "stash-pop" : "stash-apply");
      setOverlay((o) =>
        o?.kind === "apply" && o.entry.oid === entry.oid && o.restoreIndex === restoreIndex
          ? reviewed !== null
            ? { ...o, token: reviewed.token, plan: reviewed.plan, refusal: null, staged: false, inTheWay: null }
            : { ...o, token: null, plan: null, refusal, staged, inTheWay }
          : o,
      );
    });
  }
  function startApply(entry: StashEntry, pop: boolean, anchor: Element | null, restoreIndex = true) {
    show({ kind: "apply", pop, entry, anchor, restoreIndex, token: null, plan: null, refusal: null, staged: false, inTheWay: null });
    reviewApply(entry, pop, restoreIndex);
  }
  function confirmApply(o: Extract<Overlay, { kind: "apply" }>) {
    if (o.token === null || o.plan === null) return;
    close();
    void run(o.token, o.pop ? "stash-pop" : "stash-apply", { oid: o.entry.oid, selector: o.plan.selector }, o.entry);
  }

  // ---- Create branch from stash (plan.md D7, D10 0.1.8 flow, FR-023) ----

  const branchReviewed = (o: Extract<Overlay, { kind: "branch" }>, response: BridgeResponse): Overlay => {
    const reviewed = reviewedOf(response);
    if (reviewed !== null) return { ...o, token: reviewed.token, plan: reviewed.plan, refusal: null, detail: false, inTheWay: null };
    const inTheWay = inTheWayOf(response);
    const reason = isObject(response.result) ? response.result.reason : undefined;
    return { ...o, token: null, plan: null, refusal: inTheWay === null ? refusalText(response, "stash-branch") : REFUSAL.checkoutSummary, detail: reason === "local-changes", inTheWay };
  };
  // The open review checks no name, so a name edit sends no review.
  function reviewBranch(entry: StashEntry) {
    void reviewLatest({ action: "stash-branch", stash: entry.oid, name: null }, (response) => setOverlay((o) => (o?.kind === "branch" && o.entry.oid === entry.oid ? branchReviewed(o, response) : o)));
  }
  function startBranch(entry: StashEntry, anchor: Element | null) {
    show({ kind: "branch", entry, anchor, name: "", token: null, plan: null, refusal: null, detail: false, inTheWay: null, nameRefusal: null, failure: null, pending: false });
    reviewBranch(entry);
  }
  function confirmBranch(o: Extract<Overlay, { kind: "branch" }>) {
    const t = target();
    if (o.token === null || o.plan === null || o.pending || busy.current || t === null) return;
    // The 004 name rules run first (plan.md D10).
    const local = branchNameRefusal(o.name);
    if (local !== null) return setOverlay({ ...o, nameRefusal: local.code === "INVALID_REQUEST" ? BRANCH["invalid-name"] : BRANCH["reserved-name"] });
    // Cancel, a new overlay, and another repository change `seq`. The run then goes on without its popover (D-2 (a)).
    const mine = ++seq.current;
    const open = () => seq.current === mine;
    const { entry, name, token } = o;
    const { ignoredReplaced, laterUnchecked } = o.plan;
    setOverlay({ ...o, pending: true, nameRefusal: null, failure: null });
    const facts: StashRunFacts = { oid: entry.oid, selector: o.plan.selector, branch: name, ...(o.plan.start === undefined ? {} : { start: o.plan.start }) };
    const runWith = (workbenchToken: string, onProgress: OnProgress) => bridge.runWorkbench({ repositoryId: t.repositoryId }, { workbenchToken, start: true, name }, onProgress);
    // The review of the one fallback that stops the run.
    let stopped: BridgeResponse | null = null;
    const send = async (onProgress: OnProgress) => {
      const first = await runWith(token, onProgress);
      if (!fallbackOf(first) || !open()) return first;
      const again = await reviewHere(target, (now) => bridge.reviewWorkbench(now, { action: "stash-branch", stash: entry.oid, name: null }), WORKBENCH_TRUST["stash-branch"], askTrust, open);
      if (again === null) return first;
      const reviewed = reviewedOf(again);
      // A sentence that the popover did not show needs another confirm.
      if (!open() || reviewed === null || reviewed.plan.ignoredReplaced !== ignoredReplaced || reviewed.plan.laterUnchecked !== laterUnchecked) {
        stopped = again;
        return first;
      }
      facts.selector = reviewed.plan.selector;
      if (reviewed.plan.start !== undefined) facts.start = reviewed.plan.start;
      setOverlay((x) => (x?.kind === "branch" ? { ...x, token: reviewed.token, plan: reviewed.plan } : x));
      return runWith(reviewed.token, onProgress);
    };
    void run(token, "stash-branch", facts, entry, { send, phase: "branch", close: () => open() && close(), refused: (response) => branchRunText(response, name) }).then((ended) => {
      if (ended === null || !open() || !REFUSED_STATES.includes(ended.state)) return;
      const review = stopped as BridgeResponse | null;
      const input = inputRefusalOf(ended) !== null;
      setOverlay((x) => {
        if (x?.kind !== "branch") return x;
        const idle = { ...x, pending: false };
        if (review !== null) return branchReviewed(idle, review);
        // Contract Δ3 "Run input" rule 6: the token stays unused, so a corrected name can use it.
        return input ? { ...idle, nameRefusal: branchRunText(ended, name) } : { ...idle, failure: branchRunText(ended, name) };
      });
      if (review === null && !input) reviewBranch(entry);
    });
  }

  // ---- Drop (plan.md D8, D10, FR-020 to FR-022) ----

  function startDrop(entry: StashEntry, anchor: Element | null) {
    // Plan.md D15 running rule: the running reason shows only in the tooltip and the accessible description.
    if (blockedReason !== null) return blockedRunning ? undefined : onNotice(blockedReason);
    if (!stashLike(entry)) return onNotice(MENU.notStashLike);
    // Plan.md "Budgets" B1: the busy state shows before the review returns. Only the newest Drop review clears it.
    const mine = ++dropSeq.current;
    onNotice(INTEGRATE.pending);
    void reviewLatest({ action: "stash-drop", stash: entry.oid }, (response) => {
      const reviewed = reviewedOf(response);
      if (reviewed === null) return onNotice(refusalText(response, "stash-drop"));
      onNotice(null);
      show({ kind: "drop", entry, anchor, token: reviewed.token, plan: reviewed.plan });
    }).then((applied) => {
      if (!applied && mine === dropSeq.current) onNotice(null);
    });
  }

  // ---- Menu (plan.md D10, FR-004, FR-006, U-7) ----

  function items(entry: StashEntry, anchor: Element, done: (starts: boolean) => void): ActionItem[][] {
    const reason = blockedReason ?? (stashLike(entry) ? null : MENU.notStashLike);
    const item = (label: string, icon: ActionItem["icon"], start: () => void, extra: Partial<ActionItem> = {}): ActionItem => ({
      label,
      icon,
      reason,
      running: blockedRunning && reason !== null && reason === blockedReason,
      onSelect: () => {
        done(reason === null);
        if (reason === null) start();
      },
      ...extra,
    });
    return [
      [item(MENU.apply, Download04Icon, () => startApply(entry, false, anchor)), item(MENU.pop, Upload04Icon, () => startApply(entry, true, anchor)), item(MENU.branch, GitBranchIcon, () => startBranch(entry, anchor))],
      // Drop opens its dialog only after the review, so the menu returns the focus to the list first.
      [item(MENU.drop, Delete02Icon, () => startDrop(entry, anchor), { danger: true, keys: { aria: KEYS.delete.aria, text: MENU.dropKey }, onSelect: () => (done(false), reason === null && startDrop(entry, anchor)) })],
    ];
  }

  const listFocus = (anchor: Element | null) => () => anchor?.closest<HTMLElement>('[role="listbox"]') ?? true;

  const overlays = (
    <>
      {menu === null ? null : (
        <RowMenu
          label={menu.entry.selector}
          groups={(copy) => {
            const [run, drop] = items(menu.entry, menu.anchor, (starts) => {
              handoff.current = starts;
              setMenu(null);
            });
            return [run!, [{ label: MENU.copy, icon: Copy01Icon, onSelect: () => (setMenu(null), copy(menu.entry.oid)) }], drop!];
          }}
          anchor={menu.anchor}
          byKey={menu.byKey}
          handoff={handoff}
          onClose={() => setMenu(null)}
        />
      )}
      {overlay?.kind === "apply" ? <ApplyPopover o={overlay} finalFocus={listFocus(overlay.anchor)} onChange={(restoreIndex) => startApply(overlay.entry, overlay.pop, overlay.anchor, restoreIndex)} onConfirm={() => confirmApply(overlay)} onCancel={close} /> : null}
      {/* A name edit clears only the name refusal and keeps the pending open review. */}
      {overlay?.kind === "branch" ? <BranchPopover o={overlay} finalFocus={listFocus(overlay.anchor)} onChange={(name) => setOverlay((o) => (o?.kind === "branch" ? { ...o, name, nameRefusal: null } : o))} onConfirm={() => confirmBranch(overlay)} onCancel={close} /> : null}
      {overlay?.kind === "drop" ? (
        <AlertConfirm
          title={DROP.title(overlay.plan.selector)}
          body={DROP.lead}
          paths={null}
          more={null}
          notices={[DROP.warning]}
          noUndo={false}
          button={DROP.button}
          cancel={DROP.cancel}
          onConfirm={() => {
            close();
            void run(overlay.token, "stash-drop", { oid: overlay.entry.oid, selector: overlay.plan.selector }, overlay.entry);
          }}
          onCancel={close}
          finalFocus={listFocus(overlay.anchor)}
        >
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-muted-text">{DROP.entry}</dt>
            <dd className="font-mono">{overlay.plan.selector}</dd>
            <dt className="text-muted-text">{DROP.message}</dt>
            <dd className="[overflow-wrap:anywhere]">{overlay.plan.message}</dd>
            <dt className="text-muted-text">{DROP.id}</dt>
            <dd className="font-mono break-all select-text">{overlay.entry.oid}</dd>
          </dl>
        </AlertConfirm>
      ) : null}
    </>
  );

  return {
    /** The Stashes group: a right-click, Shift+F10, or the Menu key on a row. */
    openMenu(entry: StashEntry, anchor: Element, byKey: boolean) {
      handoff.current = false;
      setMenu({ entry, anchor, byKey });
    },
    /** The Stashes group: Delete on a row (FR-004). */
    drop: (entry: StashEntry, anchor: Element | null) => startDrop(entry, anchor),
    /** Plan.md D10 and M3: the stash group of the History row menu, for the entry at position 0 of the last list only (FR-005). */
    historyGroup(oid: string, anchor: Element, done: (starts: boolean) => void): ActionGroup | null {
      const entry = entries.find((e) => e.position === 0 && e.oid === oid);
      return entry === undefined ? null : { label: entry.selector, items: items(entry, anchor, done).flat() };
    },
    overlays,
  };
}

/** M8: Ctrl+Enter confirms. Events of the portal popover bubble through the React tree to this element. */
function ctrlEnter(onConfirm: (() => void) | undefined) {
  return (event: ReactKeyboardEvent) => {
    if (event.key !== "Enter" || !event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.nativeEvent.isComposing || onConfirm === undefined) return;
    event.preventDefault();
    onConfirm();
  };
}

export function PathList({ inTheWay, body, remedy }: { inTheWay: InTheWay; body: string | null; remedy: string }) {
  const id = useId();
  return (
    <div className="flex min-h-0 flex-col gap-1">
      {body === null ? null : <p id={id}>{body}</p>}
      <ul aria-labelledby={body === null ? undefined : id} className="max-h-[160px] min-h-0 overflow-y-auto rounded-sm border border-divider bg-canvas px-2 py-1.5 font-mono leading-[calc(18px+var(--grow))] select-text">
        {inTheWay.paths.map((path) => (
          <li key={path} className="break-all">
            {path}
          </li>
        ))}
      </ul>
      {inTheWay.more === 0 ? null : <p>{REFUSAL.more(inTheWay.more)}</p>}
      <p>{remedy}</p>
    </div>
  );
}

function Refusal({ text }: { text: string }) {
  return (
    <p role="alert" className="flex items-start gap-2">
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden="true" className="mt-px size-(--icon-size) shrink-0 text-removed" />
      <span>{text}</span>
    </p>
  );
}

const Replaced = ({ plan }: { plan: Plan | null }) => (
  <>
    {plan === null || plan.ignoredReplaced === 0 ? null : <p>{APPLY.ignoredReplaced(plan.ignoredReplaced)}</p>}
    {plan?.laterUnchecked ? <p>{UNCHECKED}</p> : null}
  </>
);

type PopoverParts = { finalFocus(): HTMLElement | boolean; onConfirm(): void; onCancel(): void };

function ApplyPopover({ o, finalFocus, onChange, onConfirm, onCancel }: PopoverParts & { o: Extract<Overlay, { kind: "apply" }>; onChange(restoreIndex: boolean): void }) {
  const hint = useId();
  const ready = o.token !== null;
  const refused = o.refusal !== null;
  const confirm = ready ? onConfirm : undefined;
  // The list values show until the review returns its plan.
  const selector = o.plan?.selector ?? o.entry.selector;
  return (
    <div className="contents" onKeyDown={ctrlEnter(confirm)}>
      <ConfirmPopover
        open
        anchor={o.anchor}
        title={o.pop ? APPLY.popTitle(selector) : APPLY.applyTitle(selector)}
        confirmLabel={o.pop ? APPLY.pop : APPLY.apply}
        keys={KEYS.primary}
        finalFocus={finalFocus}
        onConfirm={refused ? undefined : onConfirm}
        unavailable={ready || refused ? undefined : { reason: INTEGRATE.pending }}
        onCancel={onCancel}
      >
        <p className="[overflow-wrap:anywhere]">{APPLY.entry(selector, shortId(o.entry.oid), o.plan?.message ?? o.entry.message)}</p>
        <div className="flex flex-col gap-0.5">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={o.restoreIndex} aria-describedby={hint} onChange={(event) => onChange(event.target.checked)} />
            {APPLY.restoreIndex}
          </label>
          <span id={hint} className="ml-6 text-muted-text">
            {APPLY.restoreIndexHint}
          </span>
        </div>
        {o.pop ? <p>{APPLY.popNote}</p> : null}
        {ready && o.plan?.localChanges === true ? <p>{APPLY.localChanges}</p> : null}
        <Replaced plan={o.plan} />
        {o.refusal === null ? null : <Refusal text={o.refusal} />}
        {o.staged ? <p>{APPLY.stagedChangesRemedy}</p> : null}
        {o.inTheWay === null ? null : <PathList inTheWay={o.inTheWay} body={APPLY.inTheWayBody} remedy={APPLY.inTheWayRemedy} />}
      </ConfirmPopover>
    </div>
  );
}

function BranchPopover({ o, finalFocus, onChange, onConfirm, onCancel }: PopoverParts & { o: Extract<Overlay, { kind: "branch" }>; onChange(name: string): void }) {
  const field = useRef<HTMLInputElement>(null);
  const error = useId();
  const ready = o.token !== null;
  const refused = o.refusal !== null;
  const runs = ready && o.name !== "" && !o.pending;
  const runFailure = o.refusal ?? o.failure;
  return (
    <div className="contents" onKeyDown={ctrlEnter(runs ? onConfirm : undefined)}>
      <ConfirmPopover
        open
        anchor={o.anchor}
        title={BRANCH.title(o.entry.selector)}
        confirmLabel={BRANCH.button}
        keys={KEYS.primary}
        initialFocus={field}
        finalFocus={finalFocus}
        onConfirm={refused ? undefined : onConfirm}
        unavailable={!ready && !refused ? { reason: INTEGRATE.pending } : runs ? undefined : { reason: null }}
        onCancel={onCancel}
      >
        <p className="[overflow-wrap:anywhere]">{BRANCH.entry(o.entry.selector, shortId(o.entry.oid), o.entry.message)}</p>
        <label className="flex flex-col gap-1">
          <span>{BRANCH.name}</span>
          <input
            ref={field}
            spellCheck={false}
            autoComplete="off"
            readOnly={o.pending}
            aria-invalid={o.nameRefusal !== null}
            aria-describedby={o.nameRefusal === null ? undefined : error}
            className="h-(--h-button) rounded-sm border border-control-border bg-surface px-2"
            value={o.name}
            onChange={(event) => onChange(event.target.value)}
          />
        </label>
        {o.nameRefusal === null ? null : (
          <div id={error}>
            <Refusal text={o.nameRefusal} />
          </div>
        )}
        <p>{BRANCH.info(shortId(o.entry.parents[0] ?? ""))}</p>
        <Replaced plan={o.plan} />
        {runFailure === null ? null : <Refusal text={runFailure} />}
        {o.detail ? <p>{BRANCH.localChangesDetail}</p> : null}
        {/* The checkout check and the parent-3 check give the same refusal form, so no body names the cause. */}
        {o.inTheWay === null ? null : <PathList inTheWay={o.inTheWay} body={null} remedy={REFUSAL.checkoutRemedy} />}
      </ConfirmPopover>
    </div>
  );
}

/** M6 and M10: the outcome controls in the status bar. The outcome sentence is the status line, and the paths are status area lines. */
function OutcomeControls({ outcome, onRetry }: { outcome: StashOutcome; onRetry(): void }) {
  const copy = useCopy();
  return (
    <span data-slot="stash-outcome" className="inline-flex items-center gap-2">
      {outcome.commands.map((command, index) => (
        <Button key={index} variant="outline" size="sm" onClick={() => copy(command)}>
          {OUTCOME.copyCommand}
        </Button>
      ))}
      {outcome.retry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          {OUTCOME.retryWithoutIndex}
        </Button>
      ) : null}
    </span>
  );
}
