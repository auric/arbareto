// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Alert02Icon, ArrangeIcon, ArrowTurnBackwardIcon, Bookmark01Icon, BookmarkRemove01Icon, CherryIcon, Copy01Icon, GitBranchIcon, GitCommitIcon, GitCompareIcon, NextIcon, Search01Icon, StopCircleIcon, Tag01Icon, ThumbsDownIcon, ThumbsUpIcon, Undo02Icon, Undo03Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { BisectState, WorkspaceSnapshot } from "../../contracts/envelope";
import { MERGE_MESSAGE_BYTES } from "../../contracts/limits";
import { tagNameRefusal } from "../../contracts/tag-name";
import { useCopy } from "../app/RepositoryStates";
import type { BridgeResponse, createBridge } from "../bridge";
import { refusalText, T as BRANCH } from "../branches/texts";
import { ActionMenu, type ActionGroup, type ActionItem } from "../components/action-menu";
import { ConfirmPopover } from "../components/confirm-popover";
import { Button } from "../components/ui/button";
import { DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import { AlertConfirm } from "../changes/RevertConfirm";
import { inTheWayText, SEQUENCE_STOPPED, TEXTS } from "../integrate/texts";
import { FIND_IN_FILES_KEYS, KEYS } from "../keyboard/shortcuts";
import { useShownForm } from "../lib/shown-form";
import { isObject } from "../lib/utils";
import { shortRef } from "../refs/ReferencesSidebar";
import { RANGE_REFUSAL_TEXTS } from "../rebase/texts";
import type { Workbench } from "../state/workbench";
import { trackOperation, type StatusOperation } from "../status/OperationStatus";
import { reviewHere, WORKBENCH_TRUST, type AskTrust } from "../trust/ask";
import type { CompareRequest } from "../state/history-view";
import { AT_COMMIT, CLOSE_NAMES, CMP, EXPIRED, ITEM_BRANCH, ITEM_CHECKOUT, ITEM_COPY, ITEM_FIND, ITEM_PICK, ITEM_REBASE, ITEM_RESET, ITEM_REVERT, ITEM_TAG, ITEM_UNDO, MENU_NAME, NO_PARENT, PICK, PICK_IGNORED, PICK_ORIGIN, RESET, REVIEW_PENDING, RUNNING, SEVERAL, TAG, TAG_REASON } from "./commit-texts";
import { BUTTON, ITEM_BAD, ITEM_GOOD, ITEM_SKIP, ITEM_START_BAD, ITEM_START_GOOD, ITEM_STOP, OUTCOME, operationReason, REASON, RUN, START, STOP } from "./bisect-texts";
import { useFixupItems, type FixupOptions } from "./fixup-items";
import { branchName } from "./HistoryView";
import { UNCHECKED } from "../sync/conflict-texts";

// Feature 010 spec FR-010 to FR-015, FR-020 to FR-022, FR-030, FR-040, FR-044, FR-050. Plan D1 to D5, D11, D13 "Actions hook" and "Hard dialog". Data-model §1, §3, §4.
// Feature 024 spec FR-005, FR-006, FR-010 to FR-015, FR-030. Plan.md D7, D8, D11.

type Bridge = ReturnType<typeof createBridge>;
type Target = { repositoryId: string; repositoryGeneration: number };
type Head = WorkspaceSnapshot["head"];
type Mode = "soft" | "mixed" | "hard";
type PickAction = "cherry-pick" | "revert-commit";
/** The commits of one pick, oldest first. A Revert has one commit. */
type PickRequest = { action: PickAction; commits: readonly string[]; mainline: number | null; recordOrigin: boolean };
type RunAction = PickAction | "reset" | "create-tag";
type Parent = { oid: string; subject: string | null };
type Payload = Parameters<Bridge["reviewWorkbench"]>[1];
/** Data-model §3 `ResetPlan`: the fields that the popover and the dialog read. */
type ResetPlan = { mode: Mode; branch: string; leave: number; gain: number; reflogOnly: number; forceNote: { trackingRef: string } | null; trackedChanges: number; ignoredReplaced: number };
type Signs = { light: boolean; annotated: boolean };
type Mark = "bad" | "good" | "skip";

type Overlay =
  | { kind: "tag"; anchor: Element | null; oid: string; name: string; annotated: boolean; message: string; signs: Signs | null; error: string | null }
  | { kind: "reset"; anchor: Element | null; oid: string; undo: string | null; mode: Mode; plan: ResetPlan | null; token: string | null; error: string | null; inTheWay: { paths: string[]; more: number } | null }
  | { kind: "hard"; anchor: Element | null; oid: string; plan: ResetPlan; token: string }
  | ({ kind: "pick"; anchor: Element | null; parents: Parent[]; branch: string | null; ignored: number; unchecked: boolean; token: string | null; pending: boolean; error: string | null; note: string | null } & PickRequest)
  | { kind: "bisect-start"; anchor: Element | null; oid: string; mark: "bad" | "good"; error: string | null }
  | { kind: "bisect-stop"; anchor: Element | null; stay: boolean; expect: { head: string | null; bad: string | null } | null; error: string | null }
  // The bisect step leaves this commit of the user on no branch.
  | { kind: "bisect-leave"; anchor: Element | null; oid: string; name: string; start(): void };

/** Feature 024 plan.md D7: the facts of the Bisect group. */
export type BisectFacts = {
  /** The bisect fact of the last workspace read, or null before the first read. */
  fact: WorkspaceSnapshot["bisect"] | null;
  /** The last `readBisect` state, or null before the first state. */
  state: BisectState | null;
  reading: boolean;
  /** A fresh status read shows staged or unstaged changes. Conflicted entries go to the review, which refuses with `CONFLICTED` (spec FR-006). */
  trackedChanges: boolean;
  operationState: WorkspaceSnapshot["operationState"];
};

export type CommitActionsOptions = {
  bridge: Pick<Bridge, "reviewWorkbench" | "runWorkbench">;
  target(): Target | null;
  repositoryId: string | null;
  head: Head | null;
  /** Plan D1 "Availability": the reason that blocks every item but Copy, or null. */
  blockedReason: string | null;
  /** `blockedReason` is the running or the reconcile reason. It then shows only in the tooltip and the accessible description. */
  blockedRunning: boolean;
  onOperation(op: StatusOperation): void;
  onNotice(text: ReactNode): void;
  workbench: Pick<Workbench, "ended">;
  /** The 004 actions that the menu reuses (plan D2). */
  branches: { checkout(oid: string, anchor: Element | null): void; create(start: string | null, anchor: Element | null, commit: boolean): void };
  /** Feature 015 plan.md D10 and M3: the stash group of the row, or null. `done` closes the menu; `starts` hands the focus to the overlay. */
  stashGroup?(oid: string, anchor: Element, done: (starts: boolean) => void): ActionGroup | null;
  /** Feature 020 spec FR-013: Create fixup commit and Create squash commit show only with these facts. */
  fixup?: FixupOptions;
  /** Feature 024: the Bisect group shows only with these facts. */
  bisect?: BisectFacts;
  askTrust?: AskTrust;
  /** Feature 026 spec FR-002: "Find in files…" opens the search view for the commit. */
  findInFiles?(oid: string): void;
  /** Feature 017 FR-051: the selected commits in History row order. Empty while one row or no row is selected. */
  picked?(): readonly { oid: string }[];
  /** Feature 016 spec FR-030 and FR-032: the marked commit of the repository view, the mark, and the start of a comparison. Without it, the menu has no Compare group. */
  compare?: { marked: string | null; onMark(oid: string | null): void; onCompare(request: CompareRequest): void };
  /** Feature 023 spec FR-001: opens the interactive rebase editor with `oid` as the base. Without it, the menu has no such item. */
  rebaseOnto?(oid: string, opener: Element | null): void;
};

const reviewedOf = (response: BridgeResponse) => (response.state === "succeeded" && isObject(response.result) && isObject(response.result.plan) ? { plan: response.result.plan, token: typeof response.result.workbenchToken === "string" ? response.result.workbenchToken : null } : null);
const reasonOf = (response: BridgeResponse) => (isObject(response.result) && typeof response.result.reason === "string" ? response.result.reason : null);
const parentsOf = (value: unknown): Parent[] => (Array.isArray(value) ? value.filter((p): p is Parent => isObject(p) && typeof p.oid === "string" && (typeof p.subject === "string" || p.subject === null)) : []);
const invalid = { requestId: "", state: "rejected", code: "INVALID_REQUEST" } as BridgeResponse;
const BLANK = /^[ \t\n\r]*$/;
// Bisect.ts `bisect-mark`: the states that take no mark.
const NOT_MARKABLE: readonly BisectState["state"][] = ["unknown", "unsupported", "inconsistent", "result", "only-skipped"];
const MARK_ITEM = { bad: ITEM_BAD, good: ITEM_GOOD, skip: ITEM_SKIP } as const;
const MARK_ICON = { bad: ThumbsDownIcon, good: ThumbsUpIcon, skip: NextIcon } as const;

/** The menu, the popovers, and the Hard dialog of a History commit row. */
export function useCommitActions({ bridge, target, repositoryId, head, blockedReason, blockedRunning, onOperation, onNotice, workbench, branches, stashGroup, fixup, bisect, askTrust, findInFiles, picked, compare, rebaseOnto }: CommitActionsOptions) {
  const [menu, setMenu] = useState<{ oid: string; anchor: Element; byKey: boolean; parents: readonly string[]; pointerX: number | null; picked: readonly string[] } | null>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const shownForm = useShownForm(overlay);
  // Each review takes a number. A response of an older review or of a closed popover changes nothing.
  const seq = useRef(0);
  const busy = useRef(false);
  // True when the selected item opens a popover that takes the focus. The menu then returns no focus to the list.
  const handoff = useRef(false);
  const field = useRef<HTMLElement | null>(null);
  const [shownFor, setShownFor] = useState(repositoryId);
  if (shownFor !== repositoryId) {
    setShownFor(repositoryId);
    seq.current++;
    setMenu(null);
    setOverlay(null);
  }

  const fixupItems = useFixupItems(fixup, menu, head, blockedReason, blockedRunning);
  const current = head === null || head.state === "detached" ? null : branchName(head.target);
  const listOf = (anchor: Element | null) => (anchor?.closest<HTMLElement>('[role="listbox"]') ?? null) as HTMLElement | null;

  /** Reviews `payload` and applies the newest response only. */
  async function reviewLatest(payload: Payload, apply: (response: BridgeResponse) => void) {
    const mine = ++seq.current;
    const response = await reviewHere(target, (t) => bridge.reviewWorkbench(t, payload), WORKBENCH_TRUST[payload.action], askTrust, () => mine === seq.current);
    if (response !== null && mine === seq.current) apply(response);
  }
  const close = () => {
    seq.current++;
    setOverlay(null);
  };

  /** `EXPIRED` names `control`, the label the user selected. The status bar and the close prompt use `name`. */
  async function run(token: string, [name, running]: readonly [string, string], done: (response: BridgeResponse) => Partial<StatusOperation>, control: string = name) {
    const t = target();
    if (t === null || busy.current) return;
    busy.current = true;
    try {
      onNotice(null);
      const texts: [string, string, string] = [name, running, `${name} details`];
      const response = await trackOperation(
        "runWorkbench",
        undefined,
        (onProgress) => bridge.runWorkbench({ repositoryId: t.repositoryId }, { workbenchToken: token, start: true }, onProgress),
        (op) => onOperation({ ...op, texts, ...(op.response === null ? {} : op.response.code === "APPROVAL_EXPIRED" ? { outcome: EXPIRED(control) } : done(op.response)) }),
      );
      workbench.ended("runWorkbench", response);
    } finally {
      busy.current = false;
    }
  }

  // ---- Menu (plan D1) ----

  function reasons(oid: string) {
    const noBranch = head?.state === "detached" ? TEXTS.detached : head?.state === "unborn" ? TEXTS.unborn : null;
    return {
      checkout: blockedReason ?? (head?.state === "detached" && head.oid === oid ? AT_COMMIT : null),
      branch: blockedReason,
      tag: blockedReason,
      pick: blockedReason ?? noBranch,
      revert: blockedReason ?? noBranch,
      reset: blockedReason ?? noBranch,
      rebase: blockedReason ?? noBranch ?? (head?.state === "branch" && head.oid === oid ? RANGE_REFUSAL_TEXTS["at-head"] : null),
    };
  }

  function groups(m: NonNullable<typeof menu>, copy: (text: string) => void): ActionGroup[] {
    const r = reasons(m.oid);
    const item = (label: string, icon: IconSvgElement, reason: string | null, start: () => void, keys?: ActionItem["keys"]): ActionItem => ({
      label,
      icon,
      keys,
      reason,
      running: blockedRunning && reason !== null && reason === blockedReason,
      onSelect: () => {
        handoff.current = reason === null;
        setMenu(null);
        if (reason === null) start();
      },
    });
    const stash = stashGroup?.(m.oid, m.anchor, (starts) => {
      handoff.current = starts;
      setMenu(null);
    });
    const stashRow = stash !== null && stash !== undefined;
    // Spec FR-030: the Compare group shows on commit rows only, not on the stash row that the 015 group names. Its items read only, so `blockedReason` does not apply.
    const marked = compare?.marked ?? null;
    const compareItem = (label: string, icon: IconSvgElement, reason: string | null, start: () => void): ActionItem => ({
      label,
      icon,
      reason,
      onSelect: () => {
        setMenu(null);
        if (reason === null) start();
      },
    });
    const compareGroup: ActionGroup[] =
      compare === undefined || stashRow
        ? []
        : [
            {
              label: CMP.group,
              items: [
                marked === m.oid ? compareItem(CMP.unmark, BookmarkRemove01Icon, null, () => compare.onMark(null)) : compareItem(CMP.mark, Bookmark01Icon, null, () => compare.onMark(m.oid)),
                compareItem(CMP.marked(marked), GitCompareIcon, marked === null ? CMP.noMark : marked === m.oid ? CMP.self : null, () => compare.onCompare({ left: { kind: "commit", oid: marked! }, right: { kind: "commit", oid: m.oid } })),
                compareItem(CMP.worktree, GitCompareIcon, null, () => compare.onCompare({ left: { kind: "commit", oid: m.oid }, right: { kind: "working-tree" } })),
              ],
            },
          ];
    return [
      [
        item(ITEM_CHECKOUT, GitCommitIcon, r.checkout, () => branches.checkout(m.oid, m.anchor)),
        item(ITEM_BRANCH, GitBranchIcon, r.branch, () => branches.create(m.oid, m.anchor, true), { aria: KEYS.createBranch.aria, text: KEYS.createBranch.text }),
        item(ITEM_TAG, Tag01Icon, r.tag, () => startTag(m.oid, m.anchor)),
      ],
      [item(ITEM_PICK, CherryIcon, r.pick, () => startPick("cherry-pick", [m.oid], m.anchor, m.parents.length >= 2)), item(ITEM_REVERT, Undo03Icon, r.revert, () => startPick("revert-commit", [m.oid], m.anchor, m.parents.length >= 2)), ...fixupItems(item)],
      [...undoItem(m, item, r.reset), item(ITEM_RESET(head?.state === "detached" ? null : current), ArrowTurnBackwardIcon, r.reset, () => startReset(m.oid, m.anchor)), ...(rebaseOnto === undefined ? [] : [item(ITEM_REBASE(head?.state === "detached" ? null : current), ArrangeIcon, r.rebase, () => rebaseOnto(m.oid, listOf(m.anchor)))])],
      // Feature 024 spec FR-011 (tasks.md T092): no Bisect group on a stash row.
      ...(bisect === undefined || bisect.fact === null || stashRow ? [] : [bisectGroup(m, item, { ...bisect, fact: bisect.fact })]),
      ...compareGroup,
      // Feature 026 plan.md D7a: its own group, just before Copy commit ID.
      ...(findInFiles === undefined ? [] : [[{ label: ITEM_FIND, icon: Search01Icon, keys: FIND_IN_FILES_KEYS, onSelect: () => ((handoff.current = true), setMenu(null), findInFiles(m.oid)) }]]),
      [{ label: ITEM_COPY, icon: Copy01Icon, onSelect: () => (setMenu(null), copy(m.oid)) }],
      // Mockup board 09: the stash group follows the 010 items.
      ...(stashRow ? [stash] : []),
    ];
  }

  /** Feature 017 FR-051: with several selected rows, only Cherry-pick and Copy act. */
  function severalGroups(m: NonNullable<typeof menu>, all: ActionGroup[], copy: (text: string) => void): ActionGroup[] {
    const change = (item: ActionItem): ActionItem =>
      item.label === ITEM_PICK ? { ...item, label: SEVERAL.item(m.picked.length), onSelect: () => ((handoff.current = true), setMenu(null), startPick("cherry-pick", m.picked.toReversed(), m.anchor, false)) }
      : item.label === ITEM_COPY ? { ...item, label: SEVERAL.copy, onSelect: () => (setMenu(null), copy(m.picked.join("\n"))) }
      : { ...item, reason: SEVERAL.selectOne, running: false };
    return all.map((group) => ("items" in group ? { ...group, items: group.items.map(change) } : group.map(change)));
  }

  /** UX18: the item shows only on the commit that HEAD names. */
  function undoItem(m: NonNullable<typeof menu>, item: (label: string, icon: IconSvgElement, reason: string | null, start: () => void) => ActionItem, reset: string | null): ActionItem[] {
    if (head === null || head.state === "unborn" || head.oid !== m.oid) return [];
    const parent = m.parents[0];
    return [item(ITEM_UNDO, Undo02Icon, reset ?? (parent === undefined ? NO_PARENT : null), () => startReset(parent!, m.anchor, "soft", m.oid))];
  }

  // ---- Bisect (feature 024 plan.md D7, D8) ----

  /** The Bisect group of `m`. The reasons follow the service order of `bisect.ts`. */
  function bisectGroup(m: NonNullable<typeof menu>, item: (label: string, icon: IconSvgElement, reason: string | null, start: () => void) => ActionItem, facts: BisectFacts & { fact: WorkspaceSnapshot["bisect"] }): ActionItem[] {
    // Spec FR-006: an operation in progress gives the D11 `OPERATION_IN_PROGRESS` text. A running mutation keeps its own reason.
    const blocked = blockedReason === null || blockedRunning ? blockedReason : (operationReason(facts.operationState) ?? blockedReason);
    if (facts.fact === "none") {
      const reason = blocked ?? (facts.reading ? REASON.refreshing : head?.state === "unborn" ? REASON.unborn : facts.trackedChanges ? REASON["dirty-tree"] : null);
      return [item(ITEM_START_BAD, ThumbsDownIcon, reason, () => startBisect(m.oid, "bad", m.anchor)), item(ITEM_START_GOOD, ThumbsUpIcon, reason, () => startBisect(m.oid, "good", m.anchor))];
    }
    const stop = item(ITEM_STOP, StopCircleIcon, blocked, () => openStop(m.anchor));
    if (facts.fact === "unknown") return [stop];
    const s = facts.state;
    const markReason = (mark: Mark) =>
      blocked ??
      (s === null ? REASON.refreshing
      : s.state === "none" ? REASON["no-bisect"]
      : NOT_MARKABLE.includes(s.state) ? REASON["not-markable"]
      : s.bad === m.oid || s.good.includes(m.oid) || s.skip.includes(m.oid) ? REASON["already-marked"]
      : mark === "skip" && (s.bad === null || s.good.length === 0) ? REASON["needs-both-marks"]
      : facts.trackedChanges ? REASON["dirty-tree"]
      : null);
    // A mark opens no overlay, so the menu returns the focus to the list.
    const marked = (mark: Mark) => () => {
      handoff.current = false;
      markCommit(m.oid, mark, MARK_ITEM[mark], m.anchor);
    };
    return [...(["bad", "good", "skip"] as const).map((mark) => item(MARK_ITEM[mark], MARK_ICON[mark], markReason(mark), marked(mark))), stop];
  }

  /** Reviews `payload`, then runs it. A refusal goes to `refused`. */
  function reviewRun(payload: Extract<Payload, { action: keyof typeof RUN }>, anchor: Element | null, control: string, succeeded: string | null, refused: (text: string) => void) {
    void reviewLatest(payload, (response) => {
      const reviewed = reviewedOf(response);
      // The dialog belongs to the bisect that it opened for, so it closes.
      if (payload.action === "bisect-stop" && isBisectChanged(response)) {
        close();
        return onNotice(TEXTS.stale);
      }
      if (reviewed === null || reviewed.token === null) return refused(bisectRefusal(response, payload.action === "bisect-stop", current ?? ""));
      if (payload.action === "bisect-start" || payload.action === "bisect-stop") close();
      const token = reviewed.token;
      const start = () => void run(token, RUN[payload.action], (r) => (payload.action === "bisect-mark" && isBisectChanged(r) ? { outcome: REASON["bisect-changed"] } : bisectDone(r, succeeded)), control);
      const { unreachable } = reviewed.plan;
      if (typeof unreachable !== "string") return start();
      // A popover or dialog that opened during the review stays.
      setOverlay((o) => o ?? { kind: "bisect-leave", anchor, oid: unreachable, name: RUN[payload.action][0], start });
    });
  }

  function startBisect(oid: string, mark: "bad" | "good", anchor: Element | null) {
    setOverlay({ kind: "bisect-start", anchor, oid, mark, error: null });
  }

  function markCommit(oid: string, mark: Mark, control: string, anchor: Element | null) {
    reviewRun({ action: "bisect-mark", commit: oid, mark }, anchor, control, OUTCOME.marked(oid, mark), onNotice);
  }

  function openStop(anchor: Element | null) {
    // Plan.md D8: "Return to the start" is preselected each time.
    const s = bisect?.state ?? null;
    setOverlay({ kind: "bisect-stop", anchor, stay: false, expect: s === null ? null : { head: s.head, bad: s.bad }, error: null });
  }

  /** The focus target after a bisect overlay: the History list of a menu row, else the opener. */
  const back = (anchor: Element | null) => () => listOf(anchor) ?? (anchor instanceof HTMLElement && anchor.isConnected ? anchor : true);

  // ---- Create tag (plan D3) ----

  function startTag(oid: string, anchor: Element | null) {
    setOverlay({ kind: "tag", anchor, oid, name: "", annotated: false, message: "", signs: null, error: null });
    void reviewLatest({ action: "create-tag", name: null, target: oid, message: null }, (response) => {
      const reviewed = reviewedOf(response);
      const signs = reviewed !== null && isObject(reviewed.plan.signs) ? (reviewed.plan.signs as Signs) : null;
      setOverlay((o) => (o?.kind === "tag" && o.oid === oid ? { ...o, signs, error: reviewed === null ? tagRefusal(response, o.name) : o.error } : o));
    });
  }

  function confirmTag(o: Extract<Overlay, { kind: "tag" }>) {
    void reviewLatest({ action: "create-tag", name: o.name, target: o.oid, message: o.annotated ? o.message : null }, (response) => {
      if (shownForm.current !== o) return;
      const reviewed = reviewedOf(response);
      if (reviewed === null || reviewed.token === null) {
        setOverlay((x) => (x?.kind === "tag" ? { ...x, error: tagRefusal(response, o.name) } : x));
        // Mockup board 5: the refusal names the tag name, so Tag name takes the focus.
        return field.current?.focus();
      }
      close();
      void run(reviewed.token, said("create-tag"), (r) => (r.state === "succeeded" ? { outcome: TAG.done(o.name, o.oid) } : {}));
    });
  }

  // ---- Reset (plan D4) ----

  function reviewReset(oid: string, mode: Mode) {
    void reviewLatest({ action: "reset", target: oid, mode }, (response) => {
      const reviewed = reviewedOf(response);
      const r = isObject(response.result) ? response.result : {};
      const inTheWay = response.code === "UNTRACKED_IN_WAY" && Array.isArray(r.paths) ? { paths: r.paths.filter((p): p is string => typeof p === "string"), more: typeof r.more === "number" ? r.more : 0 } : null;
      setOverlay((o) =>
        o?.kind === "reset" && o.oid === oid
          ? // UX18: HEAD moved after the menu opened, so the parent is not the parent of the last commit.
            o.undo !== null && reviewed !== null && reviewed.plan.from !== o.undo
            ? { ...o, plan: null, token: null, inTheWay: null, error: TEXTS.stale }
            : reviewed !== null && reviewed.token !== null
            ? { ...o, plan: reviewed.plan as ResetPlan, token: reviewed.token, error: null, inTheWay: null }
            : { ...o, plan: null, token: null, inTheWay, error: inTheWay === null ? refusalText(response, current ?? "", ["reset", "Hard reset"]) : null }
          : o,
      );
    });
  }

  /** `undo` is the commit that "Undo last commit…" takes back. */
  function startReset(oid: string, anchor: Element | null, mode: Mode = "mixed", undo: string | null = null) {
    // User decision 2026-11-04: Mixed is preselected each time. UX18: Undo last commit preselects Soft.
    setOverlay({ kind: "reset", anchor, oid, undo, mode, plan: null, token: null, error: null, inTheWay: null });
    reviewReset(oid, mode);
  }

  function confirmReset(o: Extract<Overlay, { kind: "reset" }>) {
    if (o.plan === null || o.token === null) return;
    if (o.mode === "hard") return setOverlay({ kind: "hard", anchor: o.anchor, oid: o.oid, plan: o.plan, token: o.token });
    close();
    void runReset(o.token, o.oid, o.plan);
  }

  const runReset = (token: string, oid: string, plan: ResetPlan) => run(token, said("reset"), (r) => (r.state === "succeeded" ? { outcome: RESET.done(branchName(plan.branch), oid) } : {}));

  // ---- Cherry-pick and Revert (plan D5) ----

  function reviewPick(p: PickRequest) {
    const { action, commits, mainline, recordOrigin } = p;
    const update = (change: (o: Extract<Overlay, { kind: "pick" }>) => Overlay) => setOverlay((o) => (o?.kind === "pick" && o.commits === commits ? change(o) : o));
    update((o) => ({ ...o, mainline, recordOrigin, ignored: 0, unchecked: false, token: null, pending: true, error: null }));
    void reviewLatest(action === "cherry-pick" ? { action, commits: [...commits], mainline, recordOrigin } : { action, commit: commits[0]!, mainline }, (response) => {
      const reviewed = reviewedOf(response);
      const reason = response.code === "WORKBENCH_UNAVAILABLE" ? reasonOf(response) : null;
      if (reviewed !== null && reviewed.token !== null) {
        const plan = reviewed.plan;
        return update((o) => ({ ...o, parents: parentsOf(plan.parents), mainline: typeof plan.mainline === "number" ? plan.mainline : null, branch: typeof plan.branch === "string" ? branchName(plan.branch) : o.branch, ignored: typeof plan.ignoredReplaced === "number" ? plan.ignoredReplaced : 0, unchecked: plan.laterUnchecked === true, token: reviewed.token, pending: false }));
      }
      // Plan D5: the refusal names the parents. Parent 1 is preselected, and the popover reviews with it.
      if (reason === "mainline-needed") {
        update((o) => ({ ...o, parents: parentsOf(isObject(response.result) ? response.result.parents : undefined), note: null }));
        return reviewPick({ ...p, mainline: 1 });
      }
      // The next Cherry-pick or Revert reviews again without a parent. No review starts by itself, so two refusals cannot alternate.
      if (reason === "not-merge") return update((o) => ({ ...o, parents: [], mainline: null, pending: false, note: PICK.notMerge }));
      update((o) => ({ ...o, pending: false, error: pickRefusal(response, action === "cherry-pick", commits.length > 1, o.branch ?? current ?? "") }));
    });
  }

  function startPick(action: PickAction, commits: readonly string[], anchor: Element | null, merge: boolean) {
    // Plan D5: a row with two or more parents sends mainline 1. Feature 017 FR-055: the check box starts unchecked each time.
    const p: PickRequest = { action, commits, mainline: merge ? 1 : null, recordOrigin: false };
    setOverlay({ kind: "pick", ...p, anchor, parents: [], branch: current, ignored: 0, unchecked: false, token: null, pending: true, error: null, note: null });
    reviewPick(p);
  }

  function confirmPick(o: Extract<Overlay, { kind: "pick" }>) {
    if (o.token === null) return reviewPick(o);
    const pick = o.action === "cherry-pick";
    const branch = o.branch ?? "";
    close();
    void run(o.token, said(o.action), (r) => {
      const result = isObject(r.result) ? r.result : {};
      if (r.state === "succeeded") return { outcome: o.commits.length > 1 ? SEVERAL.done(o.commits.length) : PICK.done(pick, o.commits[0]!, branch) };
      if (r.state !== "failed-with-effects" || (result.operationState !== "cherry-picking" && result.operationState !== "reverting")) return {};
      const unmerged = typeof result.unmerged === "number" ? result.unmerged : 0;
      return unmerged > 0 ? { outcome: PICK.stoppedConflicts(pick, unmerged) } : { outcome: o.commits.length > 1 ? SEQUENCE_STOPPED : PICK.stopped(pick), opens: typeof result.outputTail === "string" };
    });
  }

  // ---- Overlays ----

  const focusList = (anchor: Element | null) => () => listOf(anchor) ?? true;
  const fieldRef = (element: HTMLElement | null) => void (element === null || (field.current = element));

  const overlays = (
    <>
      {menu === null ? null : <RowMenu label={menu.picked.length > 1 ? SEVERAL.menu(menu.picked.length) : MENU_NAME(menu.oid)} side="bottom" groups={(copy) => (menu.picked.length > 1 ? severalGroups(menu, groups(menu, copy), copy) : groups(menu, copy))} anchor={menu.anchor} pointerX={menu.pointerX} byKey={menu.byKey} handoff={handoff} onClose={() => setMenu(null)} />}
      {overlay?.kind === "tag" ? <TagPopover o={overlay} field={field} fieldRef={fieldRef} finalFocus={focusList(overlay.anchor)} onChange={setOverlay} onConfirm={() => confirmTag(overlay)} onCancel={close} /> : null}
      {overlay?.kind === "reset" ? (
        <ResetPopover
          o={overlay}
          branch={current ?? ""}
          field={field}
          fieldRef={fieldRef}
          finalFocus={focusList(overlay.anchor)}
          onMode={(mode) => {
            setOverlay({ ...overlay, mode, plan: null, token: null, error: null, inTheWay: null });
            reviewReset(overlay.oid, mode);
          }}
          onConfirm={() => confirmReset(overlay)}
          onCancel={close}
        />
      ) : null}
      {overlay?.kind === "hard" ? (
        <AlertConfirm
          title={RESET.hardTitle(branchName(overlay.plan.branch), overlay.oid)}
          body={RESET.hardBody(overlay.plan.trackedChanges, overlay.oid)}
          paths={null}
          more={null}
          notices={[...(overlay.plan.ignoredReplaced > 0 ? [RESET.hardIgnored(overlay.plan.ignoredReplaced, overlay.oid)] : []), ...(overlay.plan.reflogOnly > 0 ? [RESET.reflog(overlay.plan.reflogOnly)] : [])]}
          button={RESET.hardConfirm}
          cancel={RESET.hardCancel}
          onConfirm={() => {
            close();
            void runReset(overlay.token, overlay.oid, overlay.plan);
          }}
          onCancel={close}
          finalFocus={focusList(overlay.anchor)}
        />
      ) : null}
      {overlay?.kind === "bisect-start" ? (
        <ConfirmPopover
          open
          anchor={overlay.anchor}
          title={START.title}
          confirmLabel={START.button}
          finalFocus={back(overlay.anchor)}
          onConfirm={overlay.error === null ? () => reviewRun({ action: "bisect-start", commit: overlay.oid, mark: overlay.mark }, overlay.anchor, START.button, OUTCOME.started, (error) => setOverlay((o) => (o?.kind === "bisect-start" ? { ...o, error } : o))) : undefined}
          onCancel={close}
        >
          <p>{START.body}</p>
          {overlay.error === null ? null : <p role="alert">{overlay.error}</p>}
        </ConfirmPopover>
      ) : null}
      {overlay?.kind === "bisect-stop" ? (
        <StopDialog
          stay={overlay.stay}
          error={overlay.error}
          trackedChanges={bisect?.trackedChanges ?? false}
          finalFocus={back(overlay.anchor)}
          onStay={(stay) => {
            // The review of the earlier choice must not run.
            seq.current++;
            setOverlay({ ...overlay, stay, error: null });
          }}
          onConfirm={() => reviewRun({ action: "bisect-stop", stay: overlay.stay, ...(overlay.expect === null ? {} : { expect: overlay.expect }) }, overlay.anchor, STOP.button, OUTCOME.stopped, (error) => setOverlay((o) => (o?.kind === "bisect-stop" ? { ...o, error } : o)))}
          onCancel={close}
        />
      ) : null}
      {overlay?.kind === "bisect-leave" ? (
        <ConfirmPopover
          open
          anchor={overlay.anchor}
          title={`${overlay.name}?`}
          confirmLabel={overlay.name}
          finalFocus={back(overlay.anchor)}
          onConfirm={() => {
            close();
            overlay.start();
          }}
          onCancel={close}
        >
          <p>{BRANCH.unreachable(overlay.oid)}</p>
        </ConfirmPopover>
      ) : null}
      {overlay?.kind === "pick" ? (
        <PickPopover
          o={overlay}
          field={field}
          fieldRef={fieldRef}
          finalFocus={focusList(overlay.anchor)}
          onParent={(mainline) => reviewPick({ ...overlay, mainline })}
          onOrigin={(recordOrigin) => reviewPick({ ...overlay, recordOrigin })}
          onConfirm={() => confirmPick(overlay)}
          onCancel={close}
        />
      ) : null}
    </>
  );

  return {
    /** Plan D13 "Menu": a right-click, Shift+F10, or the Menu key on a commit row. `parents` are the parents of the row as Git gives them. */
    openMenu(oid: string, anchor: Element, byKey: boolean, parents: readonly string[], pointerX?: number) {
      handoff.current = false;
      const rows = picked?.() ?? [];
      setMenu({ oid, anchor, byKey, parents, pointerX: byKey || pointerX === undefined ? null : pointerX, picked: rows.some((r) => r.oid === oid) ? rows.map((r) => r.oid) : [] });
    },
    overlays,
    /** Feature 024 spec FR-012, FR-014: the bisect bar actions. They are the menu actions with HEAD as the commit. */
    bisect: {
      mark: (oid: string, mark: Mark) => reviewRun({ action: "bisect-mark", commit: oid, mark, expectHead: oid }, document.activeElement, BUTTON[mark], OUTCOME.marked(oid, mark), onNotice),
      next: () => reviewRun({ action: "bisect-next" }, document.activeElement, BUTTON.next, null, onNotice),
      stop: openStop,
    },
  };
}

const said = (action: RunAction): readonly [string, string] => [CLOSE_NAMES[action], RUNNING[action]];

const isBisectChanged = (response: BridgeResponse) => response.code === "STALE_REVIEW" && reasonOf(response) === "bisect-changed";

/** Plan.md D11 "Reasons" for a bisect refusal. Stop refuses `dirty-tree` only for "Return to the start". Other codes use the 004 text. */
function bisectRefusal(response: BridgeResponse, stop: boolean, branch: string): string {
  const reason = response.code === "WORKBENCH_UNAVAILABLE" ? reasonOf(response) : null;
  if (stop && reason === "dirty-tree") return REASON["stop-dirty-tree"];
  // Tasks.md T095: the review of a bar mark refuses when HEAD moved.
  if (isBisectChanged(response)) return REASON["bisect-changed"];
  return reason !== null && Object.hasOwn(REASON, reason) ? REASON[reason as keyof typeof REASON] : refusalText(response, branch);
}

/** Plan.md D9 and D11 "Outcomes". A run that stopped with output opens it. */
function bisectDone(r: BridgeResponse, succeeded: string | null): Partial<StatusOperation> {
  if (r.state === "succeeded") return succeeded === null ? {} : { outcome: succeeded };
  if (r.state === "canceled") return { outcome: OUTCOME.canceled };
  return isObject(r.result) && typeof r.result.outputTail === "string" && r.result.outputTail !== "" ? { outcome: OUTCOME.failed, opens: true } : {};
}

/** Plan.md D8: the modal Stop dialog, an alert dialog as the 008 `AlertConfirm`. Cancel has the first focus. "Stop bisect" is a normal button. */
function StopDialog({ stay, error, trackedChanges, finalFocus, onStay, onConfirm, onCancel }: { stay: boolean; error: string | null; trackedChanges: boolean; finalFocus(): HTMLElement | boolean; onStay(stay: boolean): void; onConfirm(): void; onCancel(): void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const reasonId = useId();
  // Spec FR-005: only "Return to the start" refuses tracked changes.
  const reason = trackedChanges ? REASON["stop-dirty-tree"] : null;
  const blocked = !stay && reason !== null;
  return (
    <AlertDialog.Root open onOpenChange={(next) => void (next || onCancel())}>
      <DialogContent showCloseButton={false} initialFocus={cancel} finalFocus={finalFocus} className="flex flex-col gap-3 sm:max-w-lg">
        <DialogTitle>{STOP.title}</DialogTitle>
        <DialogDescription className="text-foreground">{STOP.body}</DialogDescription>
        <fieldset className="flex flex-col gap-2">
          <Choice name="bisect-stop" checked={!stay} label={STOP.back} hint={STOP.backHint} reason={reason} reasonId={reasonId} onSelect={() => onStay(false)} />
          <Choice name="bisect-stop" checked={stay} label={STOP.stay} onSelect={() => onStay(true)} />
        </fieldset>
        {error === null ? null : <p role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button ref={cancel} variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button disabled={blocked} focusableWhenDisabled aria-describedby={blocked ? reasonId : undefined} onClick={blocked ? undefined : onConfirm}>
            {STOP.button}
          </Button>
        </div>
      </DialogContent>
    </AlertDialog.Root>
  );
}

/** The D11 text of a Create tag refusal. Other codes use the 004 fallback (plan D11). */
function tagRefusal(response: BridgeResponse, name: string): string {
  const reason = reasonOf(response);
  return response.code === "WORKBENCH_UNAVAILABLE" && reason !== null && Object.hasOwn(TAG_REASON, reason) ? TAG_REASON[reason]!(name) : refusalText(response, name);
}

function pickRefusal(response: BridgeResponse, pick: boolean, several: boolean, branch: string): string {
  const reason = response.code === "WORKBENCH_UNAVAILABLE" ? reasonOf(response) : null;
  const inTheWay = inTheWayText(response);
  if (inTheWay !== null) return inTheWay;
  if (several) {
    if (reason === "merge-in-selection") return SEVERAL.merge;
    if (reason === "already-on-branch" && isObject(response.result) && typeof response.result.commit === "string") return SEVERAL.onBranch(response.result.commit);
    // Contract Δ3: the list holds 2 to PICK_COMMITS different commits and no mainline, so only its order can be invalid.
    if (response.code === "INVALID_REQUEST") return SEVERAL.wrongOrder;
  }
  if (reason === "already-on-branch") return PICK.alreadyOnBranch(branch);
  if (reason === "dirty-tree") return PICK.dirtyTree(pick);
  // History selects at most PICK_COMMITS commits, so `limit` is a bound of the review reads.
  if (reason === "limit") return several ? SEVERAL.tooLarge : PICK.tooLarge;
  return refusalText(response, branch, pick ? ["cherry-pick", "Cherry-pick"] : ["revert", "Revert"]);
}

/** The row menu of a list (History, Stashes group). The menu reads the copy helper inside the `CopyFailed` provider of the window. */
export function RowMenu({ label, groups, anchor, pointerX = null, side, byKey, handoff, onClose }: { label: string; groups(copy: (text: string) => void): ActionGroup[]; anchor: Element; pointerX?: number | null; side?: "bottom"; byKey: boolean; handoff: RefObject<boolean>; onClose(): void }) {
  const copy = useCopy();
  // Mockup default 2: a right-click anchors the menu below the row at the pointer x. A key anchors it below the row start.
  const at = useMemo(() => (pointerX === null ? anchor : { contextElement: anchor, getBoundingClientRect: () => { const row = anchor.getBoundingClientRect(); return new DOMRect(pointerX, row.top, 0, row.height); } }), [anchor, pointerX]);
  // Mockup default 3: a menu with an unavailable item has width 320, so each reason wraps below its label.
  const items = groups(copy);
  const reasoned = items.some((group) => ("items" in group ? group.items : group).some((item) => item.reason != null));
  // The option is no focus target under aria-activedescendant, so the focus goes back to its list.
  return <ActionMenu label={label} groups={items} open anchor={at} side={side} width={reasoned ? 320 : undefined} byKey={byKey} finalFocus={() => (handoff.current ? false : (anchor.closest<HTMLElement>('[role="listbox"]') ?? true))} onOpenChange={(next) => void (next || onClose())} />;
}

type PopoverParts = { field: RefObject<HTMLElement | null>; fieldRef(element: HTMLElement | null): void; finalFocus(): HTMLElement | boolean; onCancel(): void; onConfirm(): void };

/** A radio with its label and its Muted hint below, as in the 004 switch choices. */
function Choice({ name, checked, label, hint, reason = null, reasonId, danger = false, inputRef, onSelect }: { name: string; checked: boolean; label: string; hint?: string; reason?: string | null; reasonId?: string; danger?: boolean; inputRef?: (element: HTMLElement | null) => void; onSelect(): void }) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="flex items-center gap-2">
        <input ref={inputRef} type="radio" name={name} checked={checked} onChange={onSelect} />
        <span className={danger ? "danger-text" : undefined}>{label}</span>
      </span>
      {hint === undefined ? null : <span className="ml-6 text-muted-text">{hint}</span>}
      {reason === null ? null : (
        <span id={reasonId} className="ml-6 text-muted-text">
          {reason}
        </span>
      )}
    </label>
  );
}

const inputClass = "rounded-sm border border-control-border bg-surface px-2";

function TagPopover({ o, field, fieldRef, finalFocus, onChange, onConfirm, onCancel }: PopoverParts & { o: Extract<Overlay, { kind: "tag" }>; onChange(o: Overlay): void }) {
  const signsLight = !o.annotated && o.signs?.light === true;
  const bytes = new TextEncoder().encode(o.message).length;
  // The contract refuses these requests before the service, so they are never sent (contract Δ3 TagName and TagMessage).
  const requestInvalid = (o.name !== "" && tagNameRefusal(o.name)?.code === "INVALID_REQUEST") || (o.annotated && !BLANK.test(o.message) && (!o.message.isWellFormed() || o.message.includes("\u0000")));
  const reason =
    o.name === "" ? { reason: null }
    : signsLight ? { reason: TAG_REASON["tag-signing"]!(o.name) }
    : o.annotated && BLANK.test(o.message) ? { reason: TAG.messageNeeded }
    : o.annotated && bytes > MERGE_MESSAGE_BYTES ? { reason: TAG_REASON["message-size"]!(o.name) }
    : requestInvalid ? { reason: refusalText(invalid, o.name) }
    : undefined;
  return (
    <ConfirmPopover open anchor={o.anchor} title={TAG.title(o.oid)} confirmLabel={TAG.button} initialFocus={field} finalFocus={finalFocus} unavailable={reason} onConfirm={onConfirm} onCancel={onCancel}>
      <label className="flex flex-col gap-1">
        <span>{TAG.name}</span>
        <input
          ref={fieldRef}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={o.error !== null}
          className={`h-(--h-button) ${inputClass}`}
          value={o.name}
          onChange={(event) => onChange({ ...o, name: event.target.value, error: null })}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && reason === undefined) {
              event.preventDefault();
              onConfirm();
            }
          }}
        />
      </label>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2">{TAG.kind}</legend>
        <Choice name="tag-kind" checked={!o.annotated} label={TAG.light} hint={TAG.lightHint} onSelect={() => onChange({ ...o, annotated: false, message: "", error: null })} />
        <Choice name="tag-kind" checked={o.annotated} label={TAG.annotated} hint={TAG.annotatedHint} onSelect={() => onChange({ ...o, annotated: true, error: null })} />
      </fieldset>
      <label className="flex flex-col gap-1">
        <span>{TAG.message}</span>
        {/* Plan D3: a typed message selects Annotated tag. */}
        <textarea rows={3} className={`py-1 ${inputClass}`} value={o.message} onChange={(event) => onChange({ ...o, message: event.target.value, annotated: event.target.value === "" ? o.annotated : true, error: null })} />
      </label>
      {o.annotated && o.signs?.annotated === true ? <p>{TAG.signs}</p> : null}
      {o.error === null ? null : <p role="alert">{o.error}</p>}
    </ConfirmPopover>
  );
}

const MODES: { mode: Mode; label: string; hint: string }[] = [
  { mode: "soft", label: RESET.soft, hint: RESET.softHint },
  { mode: "mixed", label: RESET.mixed, hint: RESET.mixedHint },
  { mode: "hard", label: RESET.hard, hint: RESET.hardHint },
];

function ResetPopover({ o, branch, field, fieldRef, finalFocus, onMode, onConfirm, onCancel }: PopoverParts & { o: Extract<Overlay, { kind: "reset" }>; branch: string; onMode(mode: Mode): void }) {
  const plan = o.plan;
  const name = plan === null ? branch : branchName(plan.branch);
  const hard = o.mode === "hard";
  const notes =
    plan === null
      ? []
      : [
          plan.leave > 0 ? RESET.leave(plan.leave, name) : null,
          plan.gain > 0 ? RESET.gain(plan.gain, name) : null,
          plan.reflogOnly > 0 ? RESET.reflog(plan.reflogOnly) : null,
          plan.forceNote === null ? null : RESET.force(shortRef(plan.forceNote.trackingRef)),
          plan.trackedChanges > 0 ? RESET.tracked(plan.trackedChanges) : null,
        ].filter((t) => t !== null);
  const refused = o.error !== null || o.inTheWay !== null;
  return (
    <ConfirmPopover
      open
      anchor={o.anchor}
      title={RESET.title(name, o.oid)}
      confirmLabel={hard ? RESET.hardButton : RESET.button}
      danger={hard}
      initialFocus={field}
      finalFocus={finalFocus}
      onConfirm={refused ? undefined : onConfirm}
      unavailable={plan === null && !refused ? { reason: null } : undefined}
      onCancel={onCancel}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2">{RESET.legend}</legend>
        {MODES.map(({ mode, label, hint }) => (
          <Choice key={mode} name="reset-mode" checked={o.mode === mode} label={label} hint={hint} danger={mode === "hard"} inputRef={o.mode === mode ? fieldRef : undefined} onSelect={() => onMode(mode)} />
        ))}
      </fieldset>
      {notes.map((note) => (
        <p key={note}>{note}</p>
      ))}
      {plan === null && !refused ? <p className="text-muted-text">{REVIEW_PENDING}</p> : null}
      {o.inTheWay === null ? null : (
        <div role="alert" className="flex min-h-0 flex-col gap-1">
          <p className="flex items-start gap-2">
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden="true" className="mt-px size-(--icon-size) shrink-0 text-removed" />
            <span>{RESET.inTheWayLead}</span>
          </p>
          <ul className="max-h-[160px] min-h-0 overflow-y-auto rounded-sm border border-divider bg-canvas px-2 py-1.5 font-mono leading-[calc(18px+var(--grow))] select-text">
            {o.inTheWay.paths.map((path) => (
              <li key={path} className="break-all">
                {path}
              </li>
            ))}
          </ul>
          <p>{RESET.inTheWayTail(o.inTheWay.more)}</p>
        </div>
      )}
      {o.error === null ? null : <p role="alert">{o.error}</p>}
    </ConfirmPopover>
  );
}

function PickPopover({ o, field, fieldRef, finalFocus, onParent, onOrigin, onConfirm, onCancel }: PopoverParts & { o: Extract<Overlay, { kind: "pick" }>; onParent(mainline: number): void; onOrigin(recordOrigin: boolean): void }) {
  const pick = o.action === "cherry-pick";
  const branch = o.branch ?? "";
  const merge = o.parents.length >= 2;
  const several = o.commits.length > 1;
  // Plan D1: the preselected parent takes the focus when the review names the parents. The popover opens before the review ends.
  useEffect(() => {
    if (merge) field.current?.focus();
  }, [merge, field]);
  return (
    <ConfirmPopover
      open
      anchor={o.anchor}
      title={several ? SEVERAL.title(o.commits.length, branch) : PICK.title(pick, o.commits[0]!, branch)}
      confirmLabel={PICK.button(pick)}
      finalFocus={finalFocus}
      onConfirm={o.error === null ? onConfirm : undefined}
      unavailable={o.pending ? { reason: null } : undefined}
      onCancel={onCancel}
    >
      <p>{several ? SEVERAL.order(o.commits) : PICK.body(pick, branch)}</p>
      {o.note === null ? null : <p>{o.note}</p>}
      {merge ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2">{PICK.legend(pick)}</legend>
          {o.parents.map((parent, index) => (
            <Choice key={parent.oid} name="pick-parent" checked={o.mainline === index + 1} label={PICK.parent(index + 1, parent.oid, parent.subject)} inputRef={o.mainline === index + 1 ? fieldRef : undefined} onSelect={() => onParent(index + 1)} />
          ))}
        </fieldset>
      ) : null}
      {pick ? (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={o.recordOrigin} onChange={(event) => onOrigin(event.target.checked)} />
          <span>{PICK_ORIGIN}</span>
        </label>
      ) : null}
      {o.ignored > 0 ? <p>{PICK_IGNORED(pick, several, o.ignored)}</p> : null}
      {o.unchecked ? <p>{UNCHECKED}</p> : null}
      {o.pending ? <p className="text-muted-text">{REVIEW_PENDING}</p> : null}
      {o.error === null ? null : <p role="alert" className="[overflow-wrap:anywhere]">{o.error}</p>}
    </ConfirmPopover>
  );
}
