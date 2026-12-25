// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useRef, useState } from "react";
import type { SYNC_ACTIONS } from "../../contracts/channel";
import { pushNoticeText, type PushNotice } from "../app/NoticeBand";
import { asks } from "../branches/ReplaceConfirm";
import type { BridgeResponse, createBridge } from "../bridge";
import { branchName } from "../history/HistoryView";
import { shortRef } from "../refs/ReferencesSidebar";
import { isObject } from "../lib/utils";
import { SYNC_NAMES, type StatusOperation, type SyncNames, REVIEW_REQUIRED_TEXT } from "../status/OperationStatus";
import { TEXTS } from "../integrate/texts";
import { conflictOutcome, QUIT } from "./conflict-texts";
import type { ConflictPlan } from "./ConflictActions";
import type { ForcePlan } from "./ForcePushConfirm";
import type { ReviewPayload } from "./PullSplitButton";
import { leftRepository, reviewHere, syncTrust, type AskTrust } from "../trust/ask";
import type { NeedsDestination, PushChoice } from "./PushPanel";

type SyncAction = (typeof SYNC_ACTIONS)[number];

// Feature 003 contract Δ3 `reviewSync` and `sync`, Δ8, data-model §2 to §8, spec FR-001 to FR-004, FR-014 to FR-016, FR-023 to FR-026, and plan.md D4, D5, D12.

type Bridge = ReturnType<typeof createBridge>;
type Target = { repositoryId: string; repositoryGeneration: number };
/** Contract Δ3 `SyncPlan`: the fields that the renderer reads. */
type Plan = {
  remotes: string[];
  destination?: { remote: string; ref: string; trackingRef: string | null };
  lease?: ForcePlan["lease"];
  upstream?: { ref: string };
  mode?: "rebase" | "merge" | null;
  needsDestination?: NeedsDestination;
  /** Feature 011 data-model §3: the local branch of the combined remote branch delete. */
  local?: { ref: string; oid: string; reflogKeeps: boolean };
} & ConflictPlan;
type Reviewed = { action: SyncAction; plan: Plan; syncReviewToken?: unknown };
/** Data-model §5 and §7: the result fields that decide the notice. */
type Result = { push?: { status: string; lease: boolean; oldObjectId: string | null }; reason?: string; integration?: { state: string; operation?: string } };

/** Feature 011 plan.md D13: the names of the status texts of a remote branch delete. */
function namesOf(action: SyncAction, plan: Plan): { names?: SyncNames; tag?: string; destination?: string } {
  const d = plan.destination;
  // Feature 017 plan.md D3 and D4: the tag name of the status texts G14 to G27.
  if ((action === "push-tag" || action === "delete-remote-tag") && d !== undefined && d.ref.startsWith("refs/tags/")) return { tag: d.ref.slice("refs/tags/".length) };
  // `remote` is a name from `git remote`: the review refuses every other destination (`remote-missing`).
  if (PUSHING.includes(action) && d !== undefined && d.ref.startsWith("refs/heads/")) return { destination: `${d.remote}/${branchName(d.ref)}` };
  if (action !== "delete-remote-branch" || d === undefined || d.trackingRef === null) return {};
  return { names: { tracking: shortRef(d.trackingRef), remote: d.remote, name: branchName(d.ref), branch: plan.local === undefined ? null : branchName(plan.local.ref) } };
}

const isReviewed = (value: unknown): value is Reviewed => isObject(value) && isObject(value.plan) && Array.isArray(value.plan.remotes);
const PUSHING: readonly SyncAction[] = ["push", "force-push"];
type Confirmed = "abort" | "continue" | "skip";
type Stopped = NonNullable<ConflictPlan["operationState"]>;
/** Contract Δ4 `discards`, `ignoredReplaced`, and `laterUnchecked`. A field in another form gives no fact, so the review is incomplete. */
const losesFit = ({ discards: d, ignoredReplaced: n, laterUnchecked: u }: Plan) => (d === undefined || (isObject(d) && typeof d.count === "number" && Array.isArray(d.paths))) && (n === undefined || typeof n === "number") && (u === undefined || u === true);
const CLEARS_MODE: readonly SyncAction[] = ["pull", "integrate", "abort", "continue", "skip"];

export type UseSyncOptions = {
  bridge: Pick<Bridge, "reviewSync" | "sync">;
  /** The repository and the newest generation, or null without a repository. */
  target(): Target | null;
  /** The open repository. Another repository ends the panel, the confirmation, and the notice. */
  repositoryId: string | null;
  /** The HEAD target (`refs/heads/<branch>`) of the newest `readWorkspace`, null for a detached HEAD, undefined before the first read. */
  headTarget: string | null | undefined;
  /** The stable key of the open worktree, "" without one. A repository that opens again gets a new `repositoryId` and the same key. */
  worktreeKey: string;
  /** The HEAD object ID of the newest `readWorkspace`, null for an unborn branch, undefined before the first read. */
  headOid: string | null | undefined;
  /** Each start, progress event, and terminal response, and each refused review, for the status bar. */
  onOperation(op: StatusOperation): void;
  /** The status bar text of a review that the renderer refuses because it lacks a contract field. */
  onRefused(text: string): void;
  /** A terminal `sync` response. The caller reads the workspace, the refs, the history, and the tracking again (FR-004, FR-013, FR-040). */
  onEnded(response: BridgeResponse): void;
  /** Feature 004 plan.md D12 "Ask": a review that needs trust asks once, then runs again. */
  askTrust?: AskTrust;
  /** The operation state of the newest `readWorkspace`. Feature 010 plan.md D6: it picks the trust action of Abort and Continue. */
  operationState?: string;
  /** The branch that the rebase of the newest `readWorkspace` moves, undefined without that fact. HEAD is detached during the rebase. */
  rebaseBranch?: string;
};

// FR-023: the notice and the branch that it belongs to. `trackingRef` is the tracking ref of the push destination.
// `before` is the object ID of `trackingRef` before the rejected push.
// `stopped` holds the operation state in which a pull of that branch stopped.
type Notice = PushNotice & { target: string; remote: string; trackingRef: string | null; before: string | null; stopped?: string };

/** The renderer side of the sync flow: review, then the push panel, the force-push confirmation, or the start. */
export function useSync({ bridge, target, repositoryId, worktreeKey, headTarget, headOid, onOperation, onRefused, onEnded, askTrust, operationState, rebaseBranch }: UseSyncOptions) {
  // `target` and `branch` are the HEAD ref of the review.
  const [panel, setPanel] = useState<{ plan: NeedsDestination; target: string | undefined } | null>(null);
  const [confirm, setConfirm] = useState<{ plan: Plan & ForcePlan; token: string; branch: string } | null>(null);
  const [notices, setNotices] = useState<Record<string, Notice | null>>({});
  const notice = notices[worktreeKey] ?? null;
  const setNotice = (next: Notice | null | ((n: Notice | null) => Notice | null)) => setNotices((all) => ({ ...all, [worktreeKey]: typeof next === "function" ? next(all[worktreeKey] ?? null) : next }));
  // The sync of each worktree that runs, or that failed while another repository was open. The failure shows once after the return.
  const kept = useRef(new Map<string, StatusOperation>());
  // FR-027: a pull that needs a mode, with the HEAD that it belongs to.
  const [modeChoice, setModeChoice] = useState<{ oid: string | null; target: string | null | undefined } | null>(null);
  // FR-042, FR-044: the reviewed Abort, Skip, or Continue that waits for its confirmation.
  const [conflictConfirm, setConflictConfirm] = useState<{ action: Confirmed; plan: Plan & { operationState: Stopped }; token: string } | null>(null);
  // FR-027: the reviewed pull that waits for the question about ignored files.
  const [replaceConfirm, setReplaceConfirm] = useState<{ plan: Plan; name: string; token: string } | null>(null);
  // The repository IDs with a sync that runs. The service refuses an overlap in one common directory with BUSY.
  const busy = useRef(new Set<string>());
  const [shownFor, setShownFor] = useState({ repositoryId, worktreeKey });
  if (shownFor.repositoryId !== repositoryId) {
    setShownFor({ repositoryId, worktreeKey });
    setNotices((all) => ({ ...all, [shownFor.worktreeKey]: null }));
    setPanel(null);
    setConfirm(null);
    setModeChoice(null);
    setConflictConfirm(null);
    setReplaceConfirm(null);
  }
  const head = useRef(headTarget);
  head.current = headTarget;
  // FR-023: a change of the branch removes the notice. A rebase that names no branch only hides it.
  const unnamed = headTarget === null && operationState === "rebasing" && rebaseBranch === undefined;
  const current = headTarget === null && operationState === "rebasing" ? rebaseBranch : headTarget;
  if (notice !== null && current !== undefined && current !== notice.target) setNotice(null);
  if (modeChoice !== null && headOid !== undefined && (headOid !== modeChoice.oid || headTarget !== modeChoice.target)) setModeChoice(null);
  // The destination and Set upstream belong to the reviewed branch.
  if (panel !== null && headTarget !== undefined && headTarget !== panel.target) setPanel(null);
  const oid = useRef(headOid);
  oid.current = headOid;

  /** Resolves with the next review: of a stale Skip or Abort of a cherry-pick sequence, or of the integration of a pull that would replace files. Null: none. */
  async function start(action: SyncAction, plan: Plan, token: string): Promise<ReviewPayload | null> {
    const t = target();
    if (t === null) return null;
    let op: StatusOperation = { requestId: crypto.randomUUID(), kind: "sync", sync: { action, remotes: plan.remotes, ...namesOf(action, plan), ...(rebaseBranch === undefined ? {} : { rebaseBranch: branchName(rebaseBranch) }) }, ...(plan.quit === true && plan.operationState !== "rebasing" ? { texts: QUIT.texts } : {}), progress: null, response: null };
    // The branch and the repository can change outside the app while the action runs.
    const branch = head.current;
    const resumes = notice?.stopped !== undefined && notice.stopped === operationState && (action === "continue" || action === "skip");
    kept.current.set(worktreeKey, op);
    onOperation(op);
    const response = await bridge.sync({ repositoryId: t.repositoryId }, { syncReviewToken: token, start: true }, (event) => {
      op = { ...op, progress: event };
      kept.current.set(worktreeKey, op);
      if (!leftRepository(target(), t)) onOperation(op);
    });
    const result = (isObject(response.result) ? response.result : {}) as Result;
    // The mode question belongs to the branch of the pull. After a switch no question shows, so no text asks for a choice.
    const moved = action === "pull" && response.state === "succeeded" && result.integration?.state === "mode-required" && head.current !== branch;
    op = { ...op, response, ...conflictOutcome(action, plan, response), ...(moved ? { outcome: REVIEW_REQUIRED_TEXT } : {}) };
    const left = leftRepository(target(), t);
    if (left && response.state !== "succeeded") kept.current.set(worktreeKey, op);
    else kept.current.delete(worktreeKey);
    if (!left) onOperation(op);
    const status = result.push?.status;
    if (PUSHING.includes(action) && response.state === "succeeded") setNotice(null);
    // Data-model §5: only reason `stale-lease` means that the remote branch changed (FR-025). Another lease rejection keeps the band as it is.
    else if (PUSHING.includes(action) && response.code === "PUSH_REJECTED" && status === "rejected" && (!result.push!.lease || result.reason === "stale-lease") && plan.destination !== undefined && typeof branch === "string") {
      const d = plan.destination;
      setNotice({ kind: result.push!.lease ? "stale" : "rejected", tracking: d.trackingRef === null ? `${shortRef(d.ref)} on ${d.remote}` : shortRef(d.trackingRef), branch: branchName(branch), target: branch, remote: d.remote, trackingRef: d.trackingRef, before: result.push!.oldObjectId });
    }
    // FR-026: a pull that integrated can offer Push, also after its stops. The caller also checks the counts. Data-model §7 `done` and `up-to-date` decide.
    const integration = result.integration;
    const integrated = response.state === "succeeded" && (integration?.state === "done" || integration?.state === "up-to-date");
    if (action === "pull" || action === "integrate" || resumes) {
      if (integrated) setNotice((n) => (n === null ? n : { ...n, kind: "pulled", stopped: undefined }));
      else if (integration?.state === "stopped") setNotice((n) => (n === null ? n : { ...n, kind: "rejected", stopped: integration.operation }));
    }
    if (left) return null;
    // Data-model §7: only `mode-required` asks. Its outcome is `succeeded`, and no integration ran.
    if (action === "pull" && response.state === "succeeded" && result.integration?.state === "mode-required" && oid.current !== undefined) setModeChoice({ oid: oid.current, target: branch });
    onEnded(response);
    // The same mode gives the decision of the pull.
    if (action === "pull" && integration?.state === "review-required") return { action: "integrate", ...(plan.mode == null ? {} : { mode: plan.mode }), ...(typeof branch === "string" ? { expectBranch: branch } : {}) };
    return response.code === "STALE_REVIEW" && plan.sequence === true && (action === "skip" || action === "abort") ? { action } : null;
  }

  /** Adds the branch that the app shows. A branch in the payload stays: the user acted on that one. */
  const named = (payload: ReviewPayload): ReviewPayload => {
    const onBranch = payload.action === "pull" || payload.action === "integrate" || payload.action === "push" || payload.action === "force-push";
    return onBranch && payload.expectBranch === undefined && typeof head.current === "string" ? { ...payload, expectBranch: head.current } : payload;
  };
  const sendReview = (payload: ReviewPayload, open?: () => boolean) => {
    const sent = named(payload);
    return reviewHere(target, (t) => bridge.reviewSync(t, sent), syncTrust(payload.action, operationState), askTrust, open);
  };

  /** Resolves with the review response when the review refused, else with null. `ask`: Skip of a sequence also asks. */
  async function run(request: ReviewPayload, ask = false): Promise<BridgeResponse | null> {
    const t = target();
    const payload = named(request);
    const branch = "expectBranch" in payload ? payload.expectBranch : undefined;
    if (t === null || busy.current.has(t.repositoryId)) return null;
    busy.current.add(t.repositoryId);
    const quit = payload.action === "abort" && payload.quit === true;
    const sequence = quit && operationState !== "rebasing";
    // A new pull, integrate, or conflict action replaces the question of the last pull.
    if (CLEARS_MODE.includes(payload.action)) setModeChoice(null);
    try {
      const review = await sendReview(payload);
      if (review === null) return null;
      const result = review.result;
      if (review.state !== "succeeded" || !isReviewed(result)) {
        // A refused review starts nothing. The status bar shows its code and reason.
        // `no-operation` for the end of a sequence: the shown state is over.
        const ended = quit && isObject(result) && result.reason === "no-operation" ? { outcome: TEXTS.stale } : {};
        onOperation({ requestId: crypto.randomUUID(), kind: "sync", sync: { action: payload.action, remotes: [] }, ...(sequence ? { texts: QUIT.texts } : {}), ...ended, progress: null, response: review });
        return review;
      }
      if (result.plan.needsDestination !== undefined) {
        if (head.current !== branch) onRefused(TEXTS.stale);
        else setPanel({ plan: result.plan.needsDestination, target: branch });
        return null;
      }
      const token = result.syncReviewToken;
      // FR-024: a force push starts only from the confirmation, and the confirmation needs the destination and the lease.
      const force = payload.action === "force-push";
      // FR-042, FR-044: the confirmations need the operation kind, and Skip also the skipped commit.
      // Feature 017 contract Δ4: Continue asks only when Git replaces files, or when Arbareto could not check it.
      const plan = result.plan;
      const loses = plan.discards !== undefined || plan.ignoredReplaced !== undefined || plan.laterUnchecked !== undefined;
      const confirmed = !quit && (payload.action === "abort" || payload.action === "skip" || (payload.action === "continue" && loses)) ? payload.action : null;
      const incomplete =
        typeof token !== "string" ||
        quit !== (plan.quit === true) ||
        !losesFit(plan) ||
        (force && (plan.destination === undefined || plan.lease === undefined || branch === undefined)) ||
        (payload.action === "integrate" && asks(plan) && plan.upstream === undefined) ||
        (confirmed !== null && (plan.operationState === undefined || (confirmed === "skip" && plan.skippedCommit === undefined)));
      if (incomplete) {
        onRefused(`${sequence ? QUIT.button : SYNC_NAMES[payload.action]} did not start: the review is incomplete.`);
        return null;
      }
      if (force && plan.lease!.count === 0) {
        // The rejected push proved that this record of the remote branch is old, so its 0 commits prove nothing.
        const old = notice !== null && notice.trackingRef === plan.lease!.trackingRef && notice.before === plan.lease!.expect;
        onRefused(old ? pushNoticeText(notice.kind === "pulled" ? { ...notice, kind: "rejected" } : notice) : `${shortRef(plan.lease!.trackingRef)} has no commits that a force push would remove. Use Push.`);
        return null;
      }
      if (force) {
        setConfirm({ plan: plan as Plan & ForcePlan, token, branch: branchName(branch!) });
        return null;
      }
      // Feature 017 FR-061: Skip of a sequence runs at once only when the review proves that Git discards and replaces no file. After a stale review it asks, because the commit can be another one.
      if (confirmed !== null && (ask || loses || confirmed === "abort" || plan.sequence !== true)) {
        setConflictConfirm({ action: confirmed, plan: plan as Plan & { operationState: Stopped }, token });
        return null;
      }
      if (payload.action === "integrate" && asks(plan)) {
        setReplaceConfirm({ plan, name: shortRef(plan.upstream!.ref), token });
        return null;
      }
      // The other conflict actions show the kind in their confirmation.
      if ((payload.action === "continue" || (payload.action === "skip" && !ask)) && plan.operationState !== operationState) {
        onRefused(TEXTS.stale);
        return null;
      }
      const next = await start(payload.action, plan, token);
      if (next === null) return null;
      busy.current.delete(t.repositoryId);
      return await run(next, true);
    } finally {
      busy.current.delete(t.repositoryId);
    }
  }

  /** Starts a reviewed plan. A second start in one repository while one runs does nothing. A stale Skip or Abort of a sequence reviews again and asks. */
  async function startOnce(action: SyncAction, plan: Plan, token: string) {
    const id = target()?.repositoryId;
    if (id === undefined || busy.current.has(id)) return;
    busy.current.add(id);
    const next = await start(action, plan, token).finally(() => busy.current.delete(id));
    if (next !== null) await run(next, true);
  }

  return {
    run: (payload: ReviewPayload) => void run(payload),
    /** Feature 011 plan.md D15: a review that starts nothing. The caller shows the plan or the refusal. */
    review: sendReview,
    /** Feature 011 plan.md D15: starts a plan that `review` gave. */
    startReviewed: (action: SyncAction, plan: Plan, token: string) => void startOnce(action, plan, token),
    /** The sync that the status bar shows after this worktree opened. An ended one shows once. */
    takeKept: () => {
      const op = kept.current.get(worktreeKey) ?? null;
      if (op?.response) kept.current.delete(worktreeKey);
      return op;
    },
    /** Contract Δ3 abort, continue, and skip. Resolves with a refused review response, else null. */
    conflictAction: (action: "abort" | "continue" | "skip" | "quit") => run(action === "quit" ? { action: "abort", quit: true } : { action }),
    modeChoice: modeChoice !== null,
    chooseMode: (mode: "rebase" | "merge") => void run({ action: "integrate", mode }),
    cancelMode: () => setModeChoice(null),
    conflictConfirm,
    confirmConflict: () => {
      if (conflictConfirm === null) return;
      setConflictConfirm(null);
      void startOnce(conflictConfirm.action, conflictConfirm.plan, conflictConfirm.token);
    },
    cancelConflict: () => setConflictConfirm(null),
    replaceConfirm,
    confirmReplace: () => {
      if (replaceConfirm === null) return;
      setReplaceConfirm(null);
      void startOnce("integrate", replaceConfirm.plan, replaceConfirm.token);
    },
    cancelReplace: () => setReplaceConfirm(null),
    panel: panel === null ? null : panel.plan,
    push: (choice: PushChoice) => {
      setPanel(null);
      void run({ action: "push", destination: choice, expectBranch: panel?.target });
    },
    closePanel: () => setPanel(null),
    confirm,
    confirmForce: () => {
      if (confirm === null) return;
      setConfirm(null);
      void startOnce("force-push", confirm.plan, confirm.token);
    },
    cancelForce: () => setConfirm(null),
    notice: unnamed ? null : notice,
    noticeActions: {
      onPull: (mode: "rebase" | "merge") => void run({ action: "pull", mode }),
      onFetch: () => void (notice === null ? undefined : run({ action: "fetch", remote: notice.remote })),
      onForcePush: () => void run({ action: "force-push" }),
      onPush: () => void run({ action: "push" }),
      onDismiss: () => setNotice(null),
    },
  };
}
