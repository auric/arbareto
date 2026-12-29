// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Alert02Icon, CloudIcon, Copy01Icon, Delete02Icon, FolderGitIcon, GitBranchIcon, GitCompareArrowsIcon, GitCompareIcon, GitMergeIcon, GitPullRequestIcon, PencilEdit02Icon, PlusSignIcon, Upload04Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import type { WorkspaceSnapshot } from "../../contracts/envelope";
import { unknownReadText, useCopy } from "../app/RepositoryStates";
import type { BridgeResponse, createBridge } from "../bridge";
import { ActionMenu, backTo, focusOf, type ActionItem } from "../components/action-menu";
import { ConfirmPopover } from "../components/confirm-popover";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "../components/ui/dialog";
import { branchName } from "../history/HistoryView";
import { KEYS, type ScopedAction } from "../keyboard/shortcuts";
import { SHOW_BRANCH_HISTORY, shortRef, showBranchHistoryItem, shownHistoryItems, type ShownHistory } from "../refs/ReferencesSidebar";
import { TEXTS as INTEGRATE } from "../integrate/texts";
import { useOneStep, useShownForm } from "../lib/shown-form";
import { isObject } from "../lib/utils";
import type { BranchEntry, Workbench } from "../state/workbench";
import { CREATE_PULL_REQUEST, type PullRequests } from "../tools/pull-request";
import { shortId, trackOperation, type StatusOperation } from "../status/OperationStatus";
import { reviewHere, WORKBENCH_TRUST, type AskTrust } from "../trust/ask";
import type { AddSelection } from "../worktrees/AddWorktreePanel";
import { CHECKOUT_BUTTON, CHECKOUT_DISCARD_BUTTON, CHECKOUT_TITLE, CMP } from "../history/commit-texts";
import type { CompareRequest } from "../state/history-view";
import { UNCHECKED } from "../sync/conflict-texts";
import type { useSync } from "../sync/useSync";
import { LeaseCommits } from "../sync/ForcePushConfirm";
import { MergedBranchesPanel } from "./MergedBranchesPanel";
import { RemoteDeleteConfirm, type RemoteDeletePlan } from "./RemoteDeleteConfirm";
import { asks, ReplaceConfirm, type Replaces } from "./ReplaceConfirm";
import { MERGED, OUTCOME, RD, refusalText, remoteRefusalText, STASH, T, UPSTREAM } from "./texts";
import { UpstreamPanel } from "./UpstreamPanel";

// Feature 004 spec FR-009 to FR-020, plan.md D3, D4, D15, D16, data-model §3 and §4, contract Δ3 and Δ14.

type Bridge = ReturnType<typeof createBridge>;
type Target = { repositoryId: string; repositoryGeneration: number };
type Choice = "keep" | "stash" | "discard";
type SwitchTarget = { ref: string } | { track: { ref: string; name: string } } | { detach: string };
/** Data-model §3: the plan fields that the confirmation reads. */
type SwitchPlan = { trackedChanges: number; trackedDigest: string; unreachable: string | null; choice: Choice } & Replaces;
/** Spec FR-009 and FR-011: the plan holds nothing that the user must confirm. */
const runsAtOnce = (plan: SwitchPlan) => plan.trackedChanges === 0 && plan.unreachable === null && !asks(plan);
/** Data-model §4. */
type DeletePlan = { oid: string; onlyHere: number; reflogKeeps: boolean };
/** Feature 011 data-model §3: the plan of a combined delete has `local`. */
type SyncDeletePlan = RemoteDeletePlan & { remotes: string[]; destination: { trackingRef: string }; local?: { ref: string; oid: string; reflogKeeps: boolean } };
/** Feature 011 data-model §7 "Delete overlay field". */
type RemotePart = { checked: boolean; plan: SyncDeletePlan | null; token: string | null; error: string | null };

/** The preselected choice. `known` is false when `readSyncSettings` failed, so no choice shows the Default tag. */
type Preset = { choice: Choice; known: boolean };

type Overlay =
  | { kind: "switch"; anchor: Element | null; display: string; target: SwitchTarget; heldBy: string | null; preset: Choice | null; choice: Choice; plan: SwitchPlan | null; token: string | null; error: string | null; commit?: true }
  | { kind: "remote"; anchor: Element | null; entry: BranchEntry; mode: "track" | "detach"; name: string; error: string | null; existing?: string }
  | { kind: "create"; anchor: Element | null; start: string; name: string; switchTo: boolean; error: string | null; commit?: true }
  // Spec FR-015: the reviewed branch that waits for the question about ignored files.
  | { kind: "replace"; anchor: Element | null; start: string; name: string; plan: Replaces; token: string; commit?: true }
  | { kind: "rename"; anchor: Element | null; entry: BranchEntry; name: string; error: string | null }
  | { kind: "delete"; entry: BranchEntry; plan: DeletePlan | null; token: string | null; error: string | null; remote: RemotePart | null }
  | { kind: "remote-delete"; entry: BranchEntry; plan: SyncDeletePlan; token: string };

export type BranchActionsOptions = {
  bridge: Pick<Bridge, "reviewWorkbench" | "runWorkbench" | "readSyncSettings">;
  target(): Target | null;
  /** The open repository. A new one reads the branches. */
  repositoryId: string | null;
  /** The newest `readRefs.refsDigest`. Each new value reads the branches again. */
  refsDigest: string | null;
  /** Reports a run to the status bar (`StatusOperation` kind `runWorkbench`). */
  onOperation(op: StatusOperation): void;
  workbench: Workbench;
  head: WorkspaceSnapshot["head"] | null;
  /** The reason that blocks every branch action: an operation in progress, a running mutation, or an unknown state. */
  blockedReason: string | null;
  /** `blockedReason` is the running or the reconcile reason. It then shows only in the tooltip and the accessible description (plan D15 running rule, 003 plan D12). */
  blockedRunning?: boolean;
  /** Shows a text in the status bar. Null clears it. */
  onNotice(text: ReactNode): void;
  /** Shows a refusal in the status bar refusal slot. Null clears it. */
  onRefusal(text: string | null): void;
  onOpenWorktree(path: string): void;
  /** The 003 push of the current branch and its unavailable reason. `quiet` marks the running or the reconcile reason (003 plan D12). */
  push: { reason: string | null; quiet?: boolean; run(): void };
  onShowBranchHistory(): void;
  /** Feature 019 spec FR-051: the selected-branches scope. Without it, the menu has no 019 items. */
  shownHistory?: ShownHistory;
  /** The WP13 Merge and Rebase panels. Without one, its item states that it cannot start here. `opener` is the row or label that started the action. */
  onMerge?(entry: BranchEntry, opener: Element | null): void;
  onRebase?(entry: BranchEntry, opener: Element | null): void;
  /** Opens the Add worktree panel with the selection (spec FR-052). Without it, the item states that it cannot start here. */
  onAddWorktree?(selection: AddSelection, opener: Element | null): void;
  /** Feature 004 plan.md D12 "Ask": a review that needs trust asks once, then runs again. */
  askTrust?: AskTrust;
  /** Feature 011 plan.md D15: the sync review and start of a remote branch delete. Without it, the remote delete states that it cannot start here. */
  sync?: Pick<ReturnType<typeof useSync>, "review" | "startReviewed">;
  /** Feature 017 plan.md D5 and D6: a branch panel opens. The host closes its other docked panels. */
  onPanel?(): void;
  /** Feature 016 spec FR-031: the comparison of HEAD and the branch. Without it, the menu has no compare item. */
  onCompare?(request: CompareRequest): void;
  /** Feature 018 plan.md D6: Create pull request of a local branch. Without it, the menu has no such item. */
  pullRequests?: PullRequests;
};

const isRefused = (response: BridgeResponse) => response.state !== "succeeded";
/** Feature 011 contract Δ3: a delete plan names its destination and its lease. */
const syncReviewedOf = (response: BridgeResponse) => {
  const r = response.result;
  return response.state === "succeeded" && isObject(r) && typeof r.syncReviewToken === "string" && isObject(r.plan) && isObject(r.plan.destination) && isObject(r.plan.lease) ? { token: r.syncReviewToken, plan: r.plan as SyncDeletePlan } : null;
};
const reviewedOf = (response: BridgeResponse) => (isObject(response.result) && typeof response.result.workbenchToken === "string" && isObject(response.result.plan) ? { token: response.result.workbenchToken, plan: response.result.plan } : null);
const ACTION_NAMES: Record<string, string> = { switch: "Switch", "create-branch": "Create branch", "rename-branch": "Rename", "delete-branch": "Delete" };
// Plan D15: the status bar name, running text, and area heading of each run.
const RUN_TEXTS: Record<string, [string, string, string]> = {
  switch: ["Switch", "Switching", "Switch details"],
  "create-branch": ["Create branch", "Creating branch", "Create branch details"],
  "rename-branch": ["Rename", "Renaming", "Rename details"],
  "delete-branch": ["Delete", "Deleting", "Delete details"],
};

/** The branch actions of the toolbar list, the references sidebar, and the history labels. It returns the actions and their overlays. */
export function useBranchActions(options: BranchActionsOptions) {
  const { bridge, target, repositoryId, refsDigest, onOperation, workbench, head, blockedReason, blockedRunning = false, onNotice, onRefusal, onOpenWorktree, push, onShowBranchHistory, shownHistory, onMerge, onRebase, onAddWorktree, askTrust, sync, onPanel, onCompare, pullRequests } = options;
  const snapshot = () => workbench.getState().branches;
  const branches = useSyncExternalStore(workbench.subscribe, snapshot, snapshot);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [menu, setMenu] = useState<{ ref: string; entry: BranchEntry; anchor: Element; back: ReturnType<typeof backTo>; byKey: boolean } | null>(null);
  // Feature 017 plan.md D5 and D6: the docked Upstream or Merged branches panel. `opened` remounts the panel, so each open starts cleared.
  const [panel, setPanel] = useState<{ kind: "upstream" | "merged"; entry: BranchEntry; opener: Element | null; opened: number } | null>(null);
  const shownForm = useShownForm(overlay);
  // The anchor is the same from the open to the close. A reload can remove a label before the close, so the element comes from the open.
  const anchor = overlay !== null && "anchor" in overlay ? overlay.anchor : null;
  const back = useMemo(() => backTo(anchor), [anchor]);
  const { once, hold, reviewed: waited } = useOneStep((waits) => onNotice(waits ? INTEGRATE.pending : null));
  /** The form `o` is open and has no edit. */
  const isShown = (o: Overlay) => () => shownForm.current === o;
  // The newest check-box review. An older answer changes nothing.
  const remoteReview = useRef(0);
  // The newest review of a switch step. An older answer changes nothing.
  const switchReview = useRef(0);
  const field = useRef<HTMLInputElement>(null);
  // True when the selected menu item opens a panel or a popover that takes the focus. The menu then returns no focus to its row.
  const handoff = useRef(false);

  // A new repository and each new refs digest read the branches. The list and the menu read them again when they open, and the store after each 004 outcome.
  // The store keeps only the newest response of the current repository generation.
  useEffect(() => {
    if (repositoryId !== null) workbench.readBranches();
  }, [workbench, repositoryId, refsDigest]);
  const openMenu = (entry: BranchEntry, anchor: Element, byKey = false) => {
    handoff.current = false;
    setMenu({ ref: entry.ref, entry, anchor, back: backTo(anchor), byKey });
    workbench.readBranches();
    if (entry.kind === "local" && !entry.invalidUtf8) pullRequests?.check(entry.name);
  };
  const [shownFor, setShownFor] = useState(repositoryId);
  if (shownFor !== repositoryId) {
    setShownFor(repositoryId);
    setOverlay(null);
    setMenu(null);
    setPanel(null);
  }

  const entries = branches !== null && branches.repositoryId === repositoryId ? branches.entries : null;
  const current = head?.state === "branch" ? branchName(head.target) : null;
  const entryOf = (ref: string) => entries?.find((e) => e.ref === ref) ?? null;
  const failure = branches !== null && branches.repositoryId === repositoryId && branches.entries === null ? (branches.code === null ? unknownReadText("The branches") : T.listFailed(branches.code)) : null;

  /** Data-model §13: `switchChoice` preselects. An unborn HEAD takes Keep changes, because Git can stash only after the first commit. */
  async function preset(): Promise<Preset> {
    if (head?.state === "unborn") return { choice: "keep", known: false };
    const response = await bridge.readSyncSettings();
    if (response.state !== "succeeded" || !isObject(response.result)) return { choice: "keep", known: false };
    return { choice: response.result.switchChoice === "stash" ? "stash" : "keep", known: true };
  }

  async function review(payload: Parameters<Bridge["reviewWorkbench"]>[1], open?: () => boolean): Promise<BridgeResponse | null> {
    return waited(reviewHere(target, (t) => bridge.reviewWorkbench(t, payload), WORKBENCH_TRUST[payload.action], askTrust, open));
  }

  /** Only Stash and reapply gives `index-flag`. The confirmation then shows its text, and the plan of Keep changes offers the other choices. */
  async function reviewChoice(switchTarget: SwitchTarget, choice: Choice, display: string, open?: () => boolean): Promise<{ response: BridgeResponse; error: string | null } | null> {
    const response = await review({ action: "switch", target: switchTarget, choice }, open);
    if (response === null || choice !== "stash" || !isObject(response.result) || response.result.reason !== "index-flag") return response && { response, error: null };
    const keep = await review({ action: "switch", target: switchTarget, choice: "keep" }, open);
    return keep && { response: keep, error: refusalText(response, display) };
  }

  async function run(token: string, action: string, display: string, detached = false) {
    const t = target();
    if (t === null) return;
    hold();
    onNotice(null);
    onRefusal(null);
    const texts = RUN_TEXTS[action]!;
    const response = await trackOperation("runWorkbench", undefined, (onProgress) => bridge.runWorkbench({ repositoryId: t.repositoryId }, { workbenchToken: token, start: true }, onProgress), (op) => onOperation({ ...op, texts }));
    workbench.ended("runWorkbench", response);
    onNotice(outcomeText(action, display, response, detached));
  }

  /** Feature 010 plan.md D2: Check out this commit. The confirmation always shows. */
  function startCheckout(oid: string, anchor: Element | null) {
    if (blockedReason !== null) return onNotice(blockedReason);
    const display = shortId(oid);
    const form: Overlay = { kind: "switch", anchor, display, target: { detach: oid }, heldBy: null, preset: null, choice: "keep", plan: null, token: null, error: null, commit: true };
    void once(async () => {
      setOverlay(form);
      await reviewSwitch({ detach: oid }, display, anchor, true);
    }, isShown(form));
  }

  /** Spec FR-009: a pick switches at once on a clean tree. `confirm` (a double-click) always shows the confirmation. */
  function startSwitch(entry: BranchEntry, anchor: Element | null, confirm: boolean) {
    if (blockedReason !== null) return onNotice(blockedReason);
    if (entry.kind === "remote") return setOverlay({ kind: "remote", anchor, entry, mode: "track", name: entry.localName ?? "", error: null });
    const base = { kind: "switch" as const, anchor, display: entry.name, target: { ref: entry.ref }, heldBy: null, preset: null, choice: "keep" as Choice, plan: null, token: null };
    if (entry.current) return confirm ? setOverlay({ ...base, error: T.sameBranch(entry.name) }) : onNotice(T.sameBranch(entry.name));
    // Spec FR-013: a branch that another worktree holds offers Open instead of a switch.
    if (entry.heldBy !== null) return confirm ? setOverlay({ ...base, heldBy: entry.heldBy, error: null }) : onOpenWorktree(entry.heldBy);
    const form: Overlay = { ...base, error: null };
    void once(async () => {
      if (confirm) setOverlay(form);
      await reviewSwitch(base.target, entry.name, anchor, confirm);
    }, confirm ? isShown(form) : undefined);
  }

  async function reviewSwitch(switchTarget: SwitchTarget, display: string, anchor: Element | null, confirm: boolean) {
    const id = ++switchReview.current;
    const { choice, known } = await preset();
    const answer = await reviewChoice(switchTarget, choice, display, () => {
      const o = shownForm.current;
      return id === switchReview.current && (!confirm || (o?.kind === "switch" && o.display === display));
    });
    if (answer === null || id !== switchReview.current) return;
    const { response, error } = answer;
    const reviewed = reviewedOf(response);
    if (isRefused(response) || reviewed === null) {
      const text = refusalText(response, display);
      if (confirm) setOverlay((o) => (o?.kind === "switch" && o.display === display ? { ...o, error: text } : o));
      else onNotice(text);
      return;
    }
    const plan = reviewed.plan as SwitchPlan;
    if (!confirm && error === null && runsAtOnce(plan)) return run(reviewed.token, "switch", display);
    const shown: Overlay = { kind: "switch", anchor, display, target: switchTarget, heldBy: null, preset: known ? choice : null, choice, plan, token: reviewed.token, error };
    // A confirmation that the user closed during the review stays closed.
    // A switch without a dialog never replaces the form that the user opened during the review.
    setOverlay((o) => ((confirm ? o?.kind === "switch" && o.display === display : o === null) ? { ...shown, ...(o?.kind === "switch" && o.commit ? { commit: true as const } : {}) } : o));
  }

  function confirmSwitch(o: Extract<Overlay, { kind: "switch" }>) {
    if (o.heldBy !== null) {
      setOverlay(null);
      return onOpenWorktree(o.heldBy);
    }
    void once(async () => {
      let token = o.token;
      // The review token binds the choice, so another choice needs a new review.
      if (o.choice !== o.plan?.choice || token === null) {
        const response = await review({ action: "switch", target: o.target, choice: o.choice }, isShown(o));
        if (response === null || shownForm.current !== o) return;
        const reviewed = reviewedOf(response);
        if (isRefused(response) || reviewed === null) return setOverlay({ ...o, error: refusalText(response, o.display) });
        // The run needs the facts that the confirmation showed. Other facts show first, and the next confirm runs that plan.
        const plan = reviewed.plan as SwitchPlan;
        if (o.plan === null || plan.trackedChanges !== o.plan.trackedChanges || plan.unreachable !== o.plan.unreachable || (plan.ignoredReplaced !== undefined && plan.ignoredReplaced !== o.plan.ignoredReplaced) || (plan.laterUnchecked && !o.plan.laterUnchecked)) return setOverlay({ ...o, plan, token: reviewed.token, error: null });
        // The confirmation shows only the count, and other files can have the same count.
        if (plan.trackedDigest !== o.plan.trackedDigest) return setOverlay({ ...o, plan, token: reviewed.token, error: INTEGRATE.staleFiles });
        token = reviewed.token;
      }
      setOverlay(null);
      await run(token, "switch", o.display, o.commit === true);
    }, isShown(o));
  }

  function confirmRemote(o: Extract<Overlay, { kind: "remote" }>) {
    // The checkout names a commit, not the branch, so the service cannot see that the branch moved. The texts then name the commit too.
    const detach = o.mode === "detach";
    const display = detach ? shortId(o.entry.oid) : o.name;
    if (detach && entryOf(o.entry.ref)?.oid !== o.entry.oid) {
      setOverlay(null);
      return onNotice(INTEGRATE.stale);
    }
    const switchTarget: SwitchTarget = o.mode === "track" ? { track: { ref: o.entry.ref, name: o.name } } : { detach: o.entry.oid };
    void once(async () => {
      const chosen = await preset();
      const answer = await reviewChoice(switchTarget, chosen.choice, display, isShown(o));
      if (answer === null || shownForm.current !== o) return;
      const { response, error } = answer;
      const reviewed = reviewedOf(response);
      if (isRefused(response) || reviewed === null) {
        // Plan D3: a taken track name offers a switch to that branch.
        const r = isObject(response.result) ? response.result : {};
        const existing = r.reason === "name-exists" && typeof r.ref === "string" ? r.ref : undefined;
        return setOverlay({ ...o, error: refusalText(response, display), existing });
      }
      setOverlay(null);
      // The plan decides: with tracked changes, an unreachable commit, or replaced ignored files, the confirmation follows.
      const plan = reviewed.plan as SwitchPlan;
      if (error === null && runsAtOnce(plan)) return run(reviewed.token, "switch", display, detach);
      setOverlay({ kind: "switch", anchor: o.anchor, display, target: switchTarget, heldBy: null, preset: chosen.known ? chosen.choice : null, choice: chosen.choice, plan, token: reviewed.token, error, ...(detach ? { commit: true as const } : {}) });
    }, isShown(o));
  }

  /** Switches to the branch that a `name-exists` refusal names. The review decides, so a stale branch list cannot pick the target. */
  function switchExisting(o: Extract<Overlay, { kind: "remote" }>, ref: string) {
    setOverlay(null);
    void once(() => reviewSwitch({ ref }, shortRef(ref), o.anchor, false));
  }

  /** `start` is null on an unborn branch, which has no commit to start from. `commit` marks the History commit menu (feature 010). */
  function startCreate(start: string | null, anchor: Element | null, commit = false) {
    if (blockedReason !== null) return onNotice(blockedReason);
    if (start === null) return onNotice(T.noCommit);
    setOverlay({ kind: "create", anchor, start, name: "", switchTo: true, error: null, ...(commit ? { commit: true as const } : {}) });
  }

  function confirmName(o: Extract<Overlay, { kind: "create" | "rename" }>) {
    void once(async () => {
      const payload = o.kind === "create" ? { action: "create-branch" as const, name: o.name, start: o.start, switchTo: o.switchTo } : { action: "rename-branch" as const, ref: o.entry.ref, name: o.name };
      const response = await review(payload, isShown(o));
      if (response === null || shownForm.current !== o) return;
      const reviewed = reviewedOf(response);
      if (isRefused(response) || reviewed === null) return setOverlay({ ...o, error: refusalText(response, o.kind === "rename" ? o.entry.name : o.name) });
      const plan = reviewed.plan as Replaces;
      if (o.kind === "create" && asks(plan)) return setOverlay({ kind: "replace", anchor: o.anchor, start: o.start, name: o.name, plan, token: reviewed.token, ...(o.commit ? { commit: true as const } : {}) });
      setOverlay(null);
      await run(reviewed.token, payload.action, o.name);
    }, isShown(o));
  }

  /** Opens the dialog of a finished review. A form that the user opened during the review stays. */
  const openReviewed = (next: Overlay) => setOverlay((o) => o ?? next);

  function startDelete(entry: BranchEntry) {
    const reason = reasons(entry).delete;
    if (reason !== null) return onNotice(reason);
    void once(async () => {
      const response = await review({ action: "delete-branch", ref: entry.ref });
      if (response === null) return;
      const reviewed = reviewedOf(response);
      if (reviewed !== null && !isRefused(response)) return openReviewed({ kind: "delete", entry, plan: reviewed.plan as DeletePlan, token: reviewed.token, error: null, remote: remoteBox(entry) ? { checked: false, plan: null, token: null, error: null } : null });
      // Plan D15: the confirmation states `config-in-include`. Other refusals go to the status bar.
      const reason = isObject(response.result) ? response.result.reason : undefined;
      if (reason === "config-in-include") openReviewed({ kind: "delete", entry, plan: null, token: null, error: refusalText(response, entry.name), remote: null });
      else onNotice(refusalText(response, entry.name));
    });
  }

  /** Feature 011 plan.md D1: X9 shows for an upstream that the branch list holds as a remote-tracking entry. */
  const remoteBox = (entry: BranchEntry) => sync !== undefined && entry.upstream !== null && entry.upstream.startsWith("refs/remotes/") && entryOf(entry.upstream) !== null;

  /** Feature 011 plan.md D1 and D2: the review of the remote-tracking `entry`, then the alert dialog. A refusal goes to the status bar. */
  function startRemoteDelete(entry: BranchEntry) {
    if (sync === undefined) return;
    void once(async () => {
      onRefusal(null);
      const response = await waited(sync.review({ action: "delete-remote-branch", ref: entry.ref }));
      if (response === null) return;
      const reviewed = syncReviewedOf(response);
      if (reviewed !== null) return openReviewed({ kind: "remote-delete", entry, plan: reviewed.plan, token: reviewed.token });
      onRefusal(remoteRefusalText(response, { tracking: entry.name, branch: null }));
    });
  }

  /** Feature 011 plan.md D3: checking X9 starts the combined review. Unchecking shows the 004 plan again. */
  function checkRemote(o: Extract<Overlay, { kind: "delete" }>, checked: boolean) {
    const id = ++remoteReview.current;
    const upstream = o.entry.upstream;
    setOverlay({ ...o, remote: { checked, plan: null, token: null, error: null } });
    if (!checked || sync === undefined || upstream === null) return;
    const tracking = shortRef(upstream);
    void (async () => {
      const response = await sync.review({ action: "delete-remote-branch", ref: upstream, local: o.entry.ref }, () => {
        const now = shownForm.current;
        return id === remoteReview.current && now?.kind === "delete" && now.entry.ref === o.entry.ref;
      });
      if (response === null || id !== remoteReview.current) return;
      const reviewed = syncReviewedOf(response);
      const remote: RemotePart =
        reviewed !== null && reviewed.plan.local !== undefined
          ? { checked: true, plan: reviewed.plan, token: reviewed.token, error: null }
          : { checked: true, plan: null, token: null, error: remoteRefusalText(response, { tracking, branch: o.entry.name }) };
      setOverlay((current) => (current?.kind === "delete" && current.entry.ref === o.entry.ref && current.remote?.checked ? { ...current, remote } : current));
    })();
  }

  /**
   * Spec FR-052 branch menu: the Add worktree selection of `entry`, or its own unavailable reason.
   * A remote branch acts as the local branch of its `localName` when that branch exists.
   */
  function addWorktreeOf(entry: BranchEntry): { reason: string; selection?: undefined } | { reason: null; selection: AddSelection } {
    let local = entry;
    if (entry.kind === "remote") {
      if (entry.localName === null) return { reason: T.addNoLocalName };
      const named = entryOf(`refs/heads/${entry.localName}`);
      if (named === null) return { reason: null, selection: { track: { ref: entry.ref, name: entry.localName } } };
      local = named;
    }
    if (local.current) return { reason: T.addCurrent };
    if (local.heldBy !== null) return { reason: T.otherWorktree(local.heldBy) };
    return { reason: null, selection: { existing: local.ref } };
  }

  /** The unavailable reason of each action on `entry`, or null (spec FR-014, FR-017, plan D4). */
  /** `blocked` collects the actions whose reason is `blockedReason`. */
  function reasons(entry: BranchEntry, blocked?: Set<string>): Record<ScopedAction | "push" | "addWorktree", string | null> {
    const isCurrent = entry.kind === "local" && entry.current;
    const noCurrent = head?.state === "detached" ? T.detachedReason : head?.state === "unborn" ? T.noCommit : null;
    const block = (action: string) => (blockedReason !== null && blocked?.add(action), blockedReason);
    const integrate = (action: string, own: string, handler: unknown) => (isCurrent ? own : (noCurrent ?? block(action) ?? (handler === undefined ? T.noPanel : null)));
    return {
      switch: isCurrent ? T.sameBranch(entry.name) : block("switch"),
      merge: integrate("merge", T.mergeCurrent(entry.name), onMerge),
      rebase: integrate("rebase", T.rebaseCurrent(entry.name), onRebase),
      createBranch: block("createBranch"),
      addWorktree: addWorktreeOf(entry).reason ?? block("addWorktree") ?? (onAddWorktree === undefined ? T.noPanel : null),
      rename: block("rename"),
      delete: isCurrent ? T.deleteCurrent : entry.heldBy !== null ? T.otherWorktree(entry.heldBy) : (block("delete") ?? (entry.kind === "remote" && sync === undefined ? T.noPanel : null)),
      push: isCurrent ? push.reason : T.pushOther,
      stageLines: null,
      unstageLines: null,
      stageEntry: null,
      previousHunk: null,
      nextHunk: null,
      primary: null,
      commitAndPush: null,
      save: null,
      deleteFiles: null,
      deletePermanently: null,
      openSubmodule: null,
      closeEditor: null,
      revertLines: null,
      revertFiles: null,
      revertCommitChange: null,
      resetToParent: null,
      cherryPickChange: null,
      resetToCommit: null,
      // Feature 013 plan.md D11: the file tool keys act only in file lists and diff bodies.
      difftool: null,
      difftoolParentWorking: null,
      difftoolCommitWorking: null,
      openVersion: null,
      openVersionWith: null,
      editFile: null,
      openFile: null,
      openFileWith: null,
      saveAs: null,
      renameFile: null,
      blame: null,
      showInTree: null,
      filterFiles: null,
      fileHistory: null,
      goToCommit: null,
      back: null,
      forward: null,
      findNext: null,
      findPrevious: null,
      blameMatch: null,
      showMatchDiff: null,
    };
  }

  /** Runs a D15 key or a menu item on `entry`. An unavailable action shows its reason in the status bar. */
  function act(entry: BranchEntry, action: ScopedAction | "push" | "addWorktree", anchor: Element | null) {
    const reason = reasons(entry)[action];
    if (reason !== null) return onNotice(reason);
    const opener = anchor === null ? null : focusOf(anchor);
    if (action === "switch") startSwitch(entry, anchor, false);
    else if (action === "merge") onMerge?.(entry, opener);
    else if (action === "rebase") onRebase?.(entry, opener);
    else if (action === "createBranch") startCreate(entry.oid, anchor);
    else if (action === "rename" && entry.kind === "local") setOverlay({ kind: "rename", anchor, entry, name: entry.name, error: null });
    else if (action === "delete" && entry.kind === "local") startDelete(entry);
    else if (action === "delete") startRemoteDelete(entry);
    else if (action === "push") push.run();
    else if (action === "addWorktree") {
      const { selection } = addWorktreeOf(entry);
      if (selection !== undefined) setPanel(null);
      if (selection !== undefined) onAddWorktree?.(selection, opener);
    }
  }

  function openPanel(kind: "upstream" | "merged", entry: BranchEntry, anchor: Element | null) {
    if (blockedReason !== null) return onNotice(blockedReason);
    onPanel?.();
    setPanel((p) => ({ kind, entry, opener: anchor === null ? null : focusOf(anchor), opened: (p?.opened ?? 0) + 1 }));
  }

  const panelProps =
    panel === null
      ? null
      : {
          branch: { ref: panel.entry.ref, name: panel.entry.name },
          bridge,
          target,
          readKey: refsDigest,
          blockedReason,
          operationRunning: blockedRunning,
          onOperation,
          onEnded: (response: BridgeResponse) => workbench.ended("runWorkbench", response),
          opener: panel.opener,
          // A run can end after another panel opened, also in another repository.
          onClose: () => setPanel((open) => (open === panel ? null : open)),
        };
  const panelNode =
    panelProps === null ? null : panel?.kind === "upstream" ? (
      <UpstreamPanel key={panel.opened} {...panelProps} remotes={(entries ?? []).filter((e) => e.kind === "remote")} />
    ) : (
      <MergedBranchesPanel key={panel?.opened} {...panelProps} askTrust={askTrust} />
    );

  function menuGroups(entry: BranchEntry, copy: (text: string) => void): ActionItem[][] {
    const blocked = new Set<string>();
    const r = reasons(entry, blocked);
    const item = (label: string, action: ScopedAction | "push" | "addWorktree", icon: IconSvgElement, danger = false): ActionItem => ({
      label,
      icon,
      keys: action === "push" || action === "addWorktree" ? undefined : { aria: KEYS[action].aria, text: KEYS[action].text },
      reason: r[action],
      running: action === "push" ? entry.kind === "local" && entry.current && push.quiet === true : blockedRunning && blocked.has(action),
      danger,
      onSelect: () => {
        // Base UI returns the menu focus after the new panel or popover took it, so these items keep the focus where they put it.
        handoff.current = r[action] === null && (action === "merge" || action === "rebase" || action === "createBranch" || action === "rename" || action === "addWorktree" || (action === "switch" && entry.kind === "remote"));
        setMenu(null);
        act(entry, action, menu?.anchor ?? null);
      },
    });
    // D16 "Branch menu groups": (1) Switch, Merge, Rebase; (2) Create branch here, Add worktree for this branch, Rename, Delete; (3) Push, Copy branch name.
    const copyItem: ActionItem = { label: T.copy, icon: Copy01Icon, onSelect: () => (setMenu(null), copy(entry.name)) };
    // Feature 017 plan.md D1: G30 follows Rename…, and G20 follows the delete item. Both open a docked panel.
    const panelItem = (label: string, kind: "upstream" | "merged", icon: IconSvgElement): ActionItem => ({
      label,
      icon,
      reason: blockedReason,
      running: blockedRunning && blockedReason !== null,
      danger: kind === "merged",
      onSelect: () => {
        handoff.current = blockedReason === null;
        setMenu(null);
        openPanel(kind, entry, menu?.anchor ?? null);
      },
    });
    const merged = panelItem(MERGED.item(entry.name), "merged", Delete02Icon);
    const integrate = [item(T.switch, "switch", GitBranchIcon), item(T.merge(current), "merge", GitMergeIcon), item(T.rebase(current, entry.name), "rebase", GitCompareArrowsIcon)];
    const create = [item(T.createHere, "createBranch", PlusSignIcon), item(T.addWorktree, "addWorktree", FolderGitIcon)];
    // Feature 019 spec FR-051: the current branch keeps the 002 item and gains only Add or Remove.
    const shown = entry.invalidUtf8 || shownHistory === undefined ? [] : shownHistoryItems(entry.ref, entry.current ? null : SHOW_BRANCH_HISTORY, shownHistory, () => setMenu(null));
    // Feature 016 spec FR-031: after Add worktree for this branch, before the destructive items. A read, so `blockedReason` does not apply.
    if (onCompare !== undefined) {
      const reason = entry.kind === "local" && entry.current ? CMP.branchCurrent : head?.state === "unborn" ? CMP.branchUnborn : null;
      const name = head === null || head.state === "detached" ? null : branchName(head.target);
      create.push({ label: CMP.branch(name), icon: GitCompareIcon, reason, onSelect: () => (setMenu(null), reason === null && onCompare({ left: { kind: "head" }, right: { kind: "branch", ref: entry.ref } })) });
    }
    // 011 plan D1: X1 follows Add worktree; 017 plan D1: G20 follows X1.
    if (entry.kind === "remote") return [integrate, [...create, item(RD.item, "delete", Delete02Icon, true), merged], [copyItem], ...(shown.length === 0 ? [] : [shown])];
    // A name that is not valid UTF-8 cannot go into a request, so it gets no item.
    const pull: ActionItem[] = pullRequests === undefined || entry.invalidUtf8 ? [] : [{ label: CREATE_PULL_REQUEST, icon: GitPullRequestIcon, reason: pullRequests.reasonOf(entry.name), onSelect: () => (setMenu(null), pullRequests.open(entry.name)) }];
    const groups = [integrate, [...create, item(T.rename, "rename", PencilEdit02Icon), panelItem(UPSTREAM.item, "upstream", CloudIcon), item(T.delete, "delete", Delete02Icon, true), merged], [item(T.push, "push", Upload04Icon), ...pull, copyItem]];
    // 002 FR-049 change: the item stays on the current branch.
    if (entry.current) groups.push([showBranchHistoryItem(() => (setMenu(null), onShowBranchHistory())), ...shown]);
    else if (shown.length > 0) groups.push(shown);
    return groups;
  }

  const overlays = (
    <>
      {menu === null ? null : (
        <BranchMenu label={T.menu(menu.entry.name)} groups={(copy) => menuGroups(entryOf(menu.ref) ?? menu.entry, copy)} anchor={menu.anchor} back={menu.back} byKey={menu.byKey} handoff={handoff} onClose={() => setMenu(null)} />
      )}
      {overlay?.kind === "switch" ? <SwitchConfirm overlay={overlay} back={back} unborn={head?.state === "unborn"} onChange={setOverlay} onConfirm={() => confirmSwitch(overlay)} onCancel={() => setOverlay(null)} /> : null}
      {overlay?.kind === "remote" ? (
        <ConfirmPopover
          open
          anchor={overlay.anchor}
          title={T.switchTitle(overlay.entry.name)}
          confirmLabel={overlay.mode === "track" ? T.createSwitch : T.switch}
          onConfirm={overlay.mode === "track" && overlay.name === "" ? undefined : () => confirmRemote(overlay)}
          onCancel={() => setOverlay(null)}
          finalFocus={back}
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="sr-only">{T.switchTitle(overlay.entry.name)}</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="remote-mode" checked={overlay.mode === "track"} onChange={() => setOverlay({ ...overlay, mode: "track", error: null, existing: undefined })} />
              {T.createLocal}
            </label>
            {overlay.mode === "track" ? (
              <div className="ml-6 flex flex-col gap-1">
                <input
                  aria-label={T.branchName}
                  spellCheck={false}
                  autoComplete="off"
                  className="h-(--h-button) rounded-sm border border-control-border bg-surface px-2"
                  value={overlay.name}
                  onChange={(event) => setOverlay({ ...overlay, name: event.target.value, error: null, existing: undefined })}
                />
                <p className="text-muted-text">{T.tracks(overlay.entry.name)}</p>
              </div>
            ) : null}
            <label className="flex items-center gap-2">
              <input type="radio" name="remote-mode" checked={overlay.mode === "detach"} onChange={() => setOverlay({ ...overlay, mode: "detach", error: null, existing: undefined })} />
              {T.detach}
            </label>
            {overlay.mode === "detach" ? <p className="ml-6 text-muted-text">{T.detachNote}</p> : null}
          </fieldset>
          {overlay.error === null ? null : <p role="alert">{overlay.error}</p>}
          {overlay.existing === undefined ? null : (
            <Button variant="outline" className="self-start" onClick={() => switchExisting(overlay, overlay.existing!)}>
              {T.switchExisting(shortRef(overlay.existing))}
            </Button>
          )}
        </ConfirmPopover>
      ) : null}
      {overlay?.kind === "create" || overlay?.kind === "rename" ? (
        <ConfirmPopover
          open
          anchor={overlay.anchor}
          title={overlay.kind === "create" ? T.createTitle(overlay.start) : T.renameTitle(overlay.entry.name)}
          confirmLabel={overlay.kind === "create" ? T.create : T.renameButton}
          initialFocus={field}
          finalFocus={back}
          onConfirm={overlay.name === "" ? undefined : () => confirmName(overlay)}
          onCancel={() => setOverlay(null)}
        >
          <input
            ref={field}
            aria-label={overlay.kind === "create" ? T.branchName : T.newName}
            aria-invalid={overlay.error !== null}
            spellCheck={false}
            autoComplete="off"
            className="h-(--h-button) rounded-sm border border-control-border bg-surface px-2"
            value={overlay.name}
            onChange={(event) => setOverlay({ ...overlay, name: event.target.value, error: null })}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing && overlay.name !== "") {
                event.preventDefault();
                confirmName(overlay);
              }
            }}
          />
          {overlay.kind === "create" ? (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={overlay.switchTo} onChange={(event) => setOverlay({ ...overlay, switchTo: event.target.checked })} />
              {T.switchNew}
            </label>
          ) : null}
          {overlay.error === null ? null : <p role="alert">{overlay.error}</p>}
        </ConfirmPopover>
      ) : null}
      {overlay?.kind === "replace" ? (
        <ReplaceConfirm
          title={T.createTitle(overlay.start)}
          name={overlay.name}
          plan={overlay.plan}
          button={T.create}
          finalFocus={back}
          onConfirm={() => {
            void once(() => {
              setOverlay(null);
              return run(overlay.token, "create-branch", overlay.name);
            });
          }}
          onCancel={() => setOverlay(null)}
        />
      ) : null}
      {overlay?.kind === "delete" ? (
        <DeleteConfirm
          overlay={overlay}
          onCancel={() => setOverlay(null)}
          onCheck={(checked) => checkRemote(overlay, checked)}
          onConfirm={(token) => {
            const remote = overlay.remote;
            // Data-model §7: a checked box sends `sync` with the sync token, never `runWorkbench`.
            if (remote?.checked) {
              setOverlay(null);
              onRefusal(null);
              if (remote.plan !== null && remote.token !== null) sync?.startReviewed("delete-remote-branch", remote.plan, remote.token);
              return;
            }
            void once(() => {
              setOverlay(null);
              return run(token, "delete-branch", overlay.entry.name);
            });
          }}
        />
      ) : null}
      {overlay?.kind === "remote-delete" ? (
        <RemoteDeleteConfirm
          plan={overlay.plan}
          onCancel={() => setOverlay(null)}
          onConfirm={() => {
            setOverlay(null);
            onRefusal(null);
            sync?.startReviewed("delete-remote-branch", overlay.plan, overlay.token);
          }}
        />
      ) : null}
    </>
  );

  return {
    /** The newest `readBranches` entries of the open repository, or null while they load or after a failed read. */
    entries,
    /** The text of a failed `readBranches`. */
    failure,
    entryOf,
    /** A pick in the toolbar list. */
    pick: (entry: BranchEntry, anchor: Element | null) => startSwitch(entry, anchor, false),
    /** A double-click on a sidebar row: the confirmation always opens. */
    confirm: (entry: BranchEntry, anchor: Element | null) => startSwitch(entry, anchor, true),
    act,
    openMenu,
    /** Reads the branches again, such as when the list opens. */
    refresh: () => workbench.readBranches(),
    /** A sidebar row or a history label by its 002 kind and short name. Without entries, it states why it does nothing. After a failed read with no newer read pending, it also reads the branches again. The same holds for a ref outside the newest entries, such as a row of an older ref list. */
    onRef(kind: "branch" | "remote", name: string, action: "menu" | "confirm" | ScopedAction, anchor: HTMLElement, byKey = false) {
      if (entries === null) {
        if (failure === null || workbench.branchesPending()) return onNotice(T.branchesLoading);
        workbench.readBranches();
        return onNotice(failure);
      }
      const entry = entryOf(`${kind === "branch" ? "refs/heads/" : "refs/remotes/"}${name}`);
      if (entry === null) {
        if (workbench.branchesPending()) return onNotice(T.branchesLoading);
        workbench.readBranches();
        return onNotice(T.notListed(name));
      }
      if (action === "menu") openMenu(entry, anchor, byKey);
      else if (action === "confirm") startSwitch(entry, anchor, true);
      else act(entry, action, anchor);
    },
    /** New branch… in the list, Ctrl+B on a history row, and Create branch here of the History commit menu (`commit` true). */
    create: startCreate,
    /** Feature 010: Check out this commit (detached HEAD) of the History commit menu. */
    checkout: startCheckout,
    overlays,
    /** Feature 017 plan.md D5 and D6: the docked branch panel, or null. */
    panel: panelNode,
    closePanel: () => setPanel(null),
  };
}

/** The menu reads the copy helper inside the `CopyFailed` provider of the window. */
function BranchMenu({ label, groups, anchor, back, byKey, handoff, onClose }: { label: string; groups(copy: (text: string) => void): ActionItem[][]; anchor: Element; back: ReturnType<typeof backTo>; byKey: boolean; handoff: RefObject<boolean>; onClose(): void }) {
  const copy = useCopy();
  return <ActionMenu label={label} groups={groups(copy)} open anchor={anchor} byKey={byKey} finalFocus={() => (handoff.current ? false : back())} onOpenChange={(next) => void (next || onClose())} />;
}

function outcomeText(action: string, display: string, response: BridgeResponse, detached: boolean): ReactNode {
  const r = isObject(response.result) ? response.result : {};
  const stash = isObject(r.stash) && typeof r.stash.state === "string" && r.stash.state in STASH ? STASH[r.stash.state]!(typeof r.stash.oid === "string" ? r.stash.oid : "") : null;
  const remedy = isObject(r.remedy) ? r.remedy : null;
  const lead =
    response.state !== "succeeded"
      ? OUTCOME.failed(ACTION_NAMES[action] ?? action, response)
      : action === "switch"
        ? detached
          ? OUTCOME.detached(display)
          : OUTCOME.switched(display)
        : action === "create-branch"
          ? OUTCOME.created(display)
          : action === "rename-branch"
            ? OUTCOME.renamed(display)
            : OUTCOME.deleted(display);
  return (
    <>
      {[lead, stash, typeof remedy?.text === "string" ? remedy.text : null].filter((part) => part !== null).join(" ")}
      {typeof remedy?.command === "string" ? (
        <>
          {" "}
          <code>{remedy.command}</code>
        </>
      ) : null}
    </>
  );
}

const CHOICES: { value: Choice; label: string }[] = [
  { value: "keep", label: T.keep },
  { value: "stash", label: T.stash },
  { value: "discard", label: T.discard },
];

function SwitchConfirm({ overlay: o, back, unborn, onChange, onConfirm, onCancel }: { overlay: Extract<Overlay, { kind: "switch" }>; back: ReturnType<typeof backTo>; unborn: boolean; onChange(o: Overlay): void; onConfirm(): void; onCancel(): void }) {
  const plan = o.plan;
  const ready = o.error === null && (o.heldBy !== null || plan !== null);
  const notes: Record<Choice, string> = { keep: T.keepNote(o.display), stash: T.stashNote, discard: T.discardNote };
  return (
    <ConfirmPopover
      open
      anchor={o.anchor}
      title={o.commit ? CHECKOUT_TITLE(o.display) : T.switchTitle(o.display)}
      confirmLabel={o.heldBy !== null ? T.open(o.heldBy) : o.commit ? (o.choice === "discard" ? CHECKOUT_DISCARD_BUTTON : CHECKOUT_BUTTON) : o.choice === "discard" ? T.discardSwitch : T.switch}
      danger={o.heldBy === null && o.choice === "discard"}
      finalFocus={back}
      onConfirm={ready ? onConfirm : undefined}
      onCancel={onCancel}
    >
      {o.commit ? <p>{T.detachNote}</p> : null}
      {o.heldBy !== null ? <p>{T.otherWorktree(o.heldBy)}</p> : null}
      {o.error !== null ? <p role="alert">{o.error}</p> : null}
      {o.error === null && o.heldBy === null && plan === null ? <p className="text-muted-text">Loading…</p> : null}
      {plan?.unreachable ? <p>{T.unreachable(plan.unreachable)}</p> : null}
      {plan?.ignoredReplaced !== undefined ? <p>{T.ignoredReplaced(plan.ignoredReplaced, o.display)}</p> : null}
      {plan?.laterUnchecked ? <p>{UNCHECKED}</p> : null}
      {plan !== null && plan.trackedChanges > 0 ? (
        <>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2">{T.tracked(plan.trackedChanges)}</legend>
            {CHOICES.map(({ value, label }) => {
              // Plan D3: Git can stash only after the first commit.
              const off = unborn && value !== "keep";
              return (
                <label key={value} className="flex flex-col gap-0.5">
                  <span className="flex items-center gap-2">
                    <input type="radio" name="switch-choice" checked={o.choice === value} disabled={off} onChange={() => onChange({ ...o, choice: value, error: null })} />
                    <span className={value === "discard" ? "danger-text" : undefined}>{label}</span>
                    {value === o.preset ? <span className="chip">{T.defaultTag}</span> : null}
                  </span>
                  <span className="ml-6 text-muted-text">{off ? T.unborn : notes[value]}</span>
                </label>
              );
            })}
          </fieldset>
          <p className="text-muted-text">{T.settingsNote}</p>
        </>
      ) : null}
    </ConfirmPopover>
  );
}

function DeleteConfirm({ overlay: o, onCancel, onCheck, onConfirm }: { overlay: Extract<Overlay, { kind: "delete" }>; onCancel(): void; onCheck(checked: boolean): void; onConfirm(token: string): void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const reasonId = useId();
  const plan = o.plan;
  const remote = o.remote;
  const tracking = o.entry.upstream === null ? "" : shortRef(o.entry.upstream);
  const combined = remote?.checked && remote.plan?.local !== undefined ? { ...remote.plan, local: remote.plan.local } : null;
  // Plan D3: while the check-box review runs or refuses, Delete stays visible, disabled, and focusable.
  const pending = remote?.checked === true && combined === null;
  return (
    <Dialog open onOpenChange={(next) => void (next || onCancel())}>
      <DialogContent showCloseButton={false} initialFocus={cancel} className="flex flex-col gap-2 sm:max-w-lg">
        <DialogTitle className="[overflow-wrap:anywhere]">{T.deleteTitle(o.entry.name)}</DialogTitle>
        {o.error !== null ? <p role="alert">{o.error}</p> : null}
        {remote === null || plan === null ? null : (
          <label className="flex items-start gap-2 [overflow-wrap:anywhere]">
            <input type="checkbox" className="mt-0.5" checked={remote.checked} onChange={(event) => onCheck(event.target.checked)} />
            {RD.alsoDelete(tracking)}
          </label>
        )}
        {pending ? (
          remote.error === null ? (
            <p id={reasonId} className="text-muted-text">
              {RD.loading}
            </p>
          ) : (
            <p id={reasonId} role="alert" className="flex items-start gap-2 [overflow-wrap:anywhere]">
              <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden="true" className="mt-px size-(--icon-size) shrink-0 text-removed" />
              <span>{remote.error}</span>
            </p>
          )
        ) : null}
        {combined === null ? null : (
          <>
            <p className="[overflow-wrap:anywhere]">{combined.lease.count > 0 ? RD.bothLost(o.entry.name, tracking, combined.lease.count) : RD.bothNoneLost(o.entry.name, tracking)}</p>
            {combined.lease.count > 0 ? <LeaseCommits lease={combined.lease} label={RD.list(tracking)} /> : null}
            <p>{combined.local.reflogKeeps ? T.reflogKeeps(combined.local.oid) : T.noReflog(combined.local.oid)}</p>
            <p className="flex items-start gap-2 rounded-sm bg-warning-fill p-2 [overflow-wrap:anywhere]">
              <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden="true" className="mt-px size-(--icon-size) shrink-0 text-warning" />
              <span>{RD.warning(tracking, combined.destination.url)}</span>
            </p>
          </>
        )}
        {plan === null || remote?.checked ? null : (
          <>
            <p>{plan.onlyHere > 0 ? T.onlyHere(o.entry.name, plan.onlyHere) : T.noneLost(o.entry.name)}</p>
            <p>{plan.reflogKeeps ? T.reflogKeeps(plan.oid) : T.noReflog(plan.oid)}</p>
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button ref={cancel} variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          {plan === null || o.token === null ? null : (
            <Button className="danger-button" disabled={pending} focusableWhenDisabled aria-describedby={pending ? reasonId : undefined} onClick={pending ? undefined : () => onConfirm(o.token!)}>
              {T.deleteButton}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
