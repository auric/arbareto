// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Archive02Icon } from "@hugeicons/core-free-icons";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type InputHTMLAttributes } from "react";
import { MERGE_MESSAGE_BYTES } from "../../contracts/limits";
import type { BridgeResponse, createBridge } from "../bridge";
import { refusalText } from "../branches/texts";
import { DockedPanel } from "../components/docked-panel";
import { EXPIRED } from "../history/commit-texts";
import { TEXTS as INTEGRATE } from "../integrate/texts";
import { isObject } from "../lib/utils";
import { trackOperation, type StatusOperation } from "../status/OperationStatus";
import { reviewWithTrust, WORKBENCH_TRUST, type AskTrust } from "../trust/ask";
import { stashOutcome, withLock } from "./outcome";
import { inTheWayOf, PathList, type InTheWay } from "./StashActions";
import { OUTCOME, PANEL, RUN_TEXTS as RUNS } from "./texts";

// Feature 015 spec FR-003, FR-011 to FR-013, FR-037, plan.md D4, D10 "Stash panel", D11, M4; data-model §5, §6, §7.

export type StashPanelProps = {
  bridge: Pick<ReturnType<typeof createBridge>, "reviewWorkbench" | "runWorkbench">;
  target: { repositoryId: string; repositoryGeneration: number } | null;
  /** The workbench reason that blocks every mutation, or null. */
  blockedReason: string | null;
  /** True while a mutation runs. Plan D15 running rule: the reason then shows only in the tooltip and the accessible description. */
  operationRunning: boolean;
  /** Reports the run to the status bar (`StatusOperation` kind `runWorkbench`) with the plan.md "Texts" outcome. */
  onOperation(op: StatusOperation): void;
  /** Plan.md D4, D11: the `%gd` of `oid` in the first `readStashes` result after the run response, or null. Call it before `onEnded`. */
  createdSelector?(oid: string): Promise<string | null>;
  /** Replaces the outcome line of the shown operation `requestId` only. */
  onOutcome?(requestId: string, outcome: string): void;
  /** The store's `ended("runWorkbench", response)`. */
  onEnded(response: BridgeResponse): void;
  /** The control that opened the panel. Close returns the focus to it. */
  opener?: Element | null;
  onClose(): void;
  askTrust?: AskTrust;
};

type Push = { action: "stash-push"; message: string | null; includeUntracked: boolean; keepIndex: boolean; staged: boolean };
type Plan = { submodules: boolean; ignoredReplaced: number };
type Review = { token: string | null; plan: Plan | null; refusal: string | null; inTheWay: InTheWay | null };

const BLANK = /^[ \t\n\r]*$/;
const RUN_TEXTS = RUNS["stash-push"];
const NAME = RUN_TEXTS[0];
const REASONS: Record<string, string> = { "nothing-to-stash": PANEL["nothing-to-stash"], "nothing-staged": PANEL["nothing-staged"], unborn: PANEL.unborn, "message-size": PANEL["message-size"] };

function reviewOf(response: BridgeResponse): Review {
  const r = isObject(response.result) ? response.result : {};
  const token = response.state === "succeeded" && typeof r.workbenchToken === "string" ? r.workbenchToken : null;
  // The `nothing-to-stash` refusal carries the plan too (data-model §6, O-20).
  const plan = isObject(r.plan) && typeof r.plan.submodules === "boolean" && typeof r.plan.ignoredReplaced === "number" ? { submodules: r.plan.submodules, ignoredReplaced: r.plan.ignoredReplaced } : null;
  if (token !== null) return { token, plan, refusal: null, inTheWay: null };
  const inTheWay = inTheWayOf(response);
  if (inTheWay !== null) return { token, plan, refusal: PANEL.inTheWaySummary, inTheWay };
  const reason = typeof r.reason === "string" ? r.reason : null;
  const refusal =
    response.code === "TRUST_REQUIRED" || response.code === "TRUST_CHANGED"
      ? INTEGRATE.trust
      : response.code === "OPERATION_IN_PROGRESS"
        ? INTEGRATE.operationInProgress
        : response.code === "WORKBENCH_UNAVAILABLE" && reason !== null && Object.hasOwn(REASONS, reason)
          ? REASONS[reason]!
          : withLock(response, refusalText(response, ""));
  return { token, plan, refusal, inTheWay: null };
}

/** Plan.md D10 (T088): the plan facts that the panel notes show. In-the-way paths come only with a refusal, which gives no token. */
const samePlan = (a: Plan | null, b: Plan | null) => a === b || (a !== null && b !== null && a.submodules === b.submodules && a.ignoredReplaced === b.ignoredReplaced);

function Option({ label, note, ...input }: { label: string; note: string | null } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="flex flex-col">
      <label className="flex items-center gap-2">
        <input type="checkbox" {...input} aria-describedby={note === null ? undefined : id} />
        {label}
      </label>
      {note === null ? null : (
        <span id={id} className="text-muted-text" style={{ paddingLeft: 22 }}>
          {note}
        </span>
      )}
    </div>
  );
}

/** The docked Stash panel. The panel confirms the shown plan: Stash reviews again and runs at once only when the fresh plan is the same (plan.md D10). */
export function StashPanel({ bridge, target, blockedReason, operationRunning, onOperation, onEnded, opener, onClose, askTrust, createdSelector, onOutcome }: StashPanelProps) {
  // FR-011: every open mounts a new panel, so the field and the check boxes start cleared.
  const [message, setMessage] = useState("");
  const [includeUntracked, setIncludeUntracked] = useState(false);
  const [keepIndex, setKeepIndex] = useState(false);
  const [staged, setStaged] = useState(false);
  const [review, setReview] = useState<{ key: string; value: Review } | null>(null);
  // A refused Stash review shows apart from the open review, so Stash stays available for the next try. An option change clears it.
  const [failure, setFailure] = useState<{ key: string; value: Review } | null>(null);
  // T-1 shows after a Stash press that did not run. Only the next Stash press or option change clears it, not a new repository generation.
  const [checkChanged, setCheckChanged] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const ids = { message: useId(), hint: useId() };
  useLayoutEffect(() => field.current?.focus(), []);
  // Close and Esc unmount the panel. They cancel a pending Stash (constitution I).
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  // The open review sends no message, so typing sends no review. Stash sends the message.
  const payload: Push = { action: "stash-push", message: null, includeUntracked, keepIndex, staged };
  const key = JSON.stringify(payload);
  const currentKey = useRef(key);
  currentKey.current = key;
  const send = (p: Push) => (target === null ? null : reviewWithTrust(() => bridge.reviewWorkbench(target, p), WORKBENCH_TRUST["stash-push"], askTrust));
  // Latest wins: each option change sends one review, and an older response is dropped.
  const seq = useRef(0);
  const latest = useRef(send);
  latest.current = send;
  const repositoryId = target?.repositoryId ?? null;
  const generation = target?.repositoryGeneration ?? null;
  useEffect(() => {
    const mine = ++seq.current;
    void latest.current(JSON.parse(key) as Push)?.then((response) => {
      if (mine === seq.current) setReview({ key, value: reviewOf(response) });
    });
  }, [key, repositoryId, generation]);

  const shown = review?.key === key ? review.value : null;
  const messageReason = new TextEncoder().encode(message).length > MERGE_MESSAGE_BYTES ? PANEL["message-size"] : null;
  const reason = blockedReason ?? (shown === null ? INTEGRATE.pending : (shown.refusal ?? messageReason));
  // T-1 asks for another press, so it shows only while Stash can run.
  const changedNote = checkChanged && reason === null;

  // One Stash at a time: a second Ctrl+Enter during the review sends nothing.
  const busy = useRef(false);
  async function run() {
    if (busy.current) return;
    busy.current = true;
    setFailure(null);
    setCheckChanged(false);
    const response = await send({ ...payload, message: BLANK.test(message) ? null : message });
    busy.current = false;
    // An option change during the review owns the panel. The run is for the old options, so it does not start.
    if (response === null || !alive.current) return;
    if (currentKey.current !== key) return setCheckChanged(true);
    const again = reviewOf(response);
    if (again.token === null) return setFailure({ key, value: again });
    if (!samePlan(again.plan, shown?.plan ?? null)) {
      setCheckChanged(true);
      return setReview({ key, value: again });
    }
    const token = again.token;
    onClose();
    const t = target!;
    const ended = await trackOperation(
      "runWorkbench",
      undefined,
      (onProgress) => bridge.runWorkbench({ repositoryId: t.repositoryId }, { workbenchToken: token, start: true }, onProgress),
      (op) => {
        const response = op.response;
        if (response === null) return onOperation({ ...op, texts: RUN_TEXTS, ...(op.progress?.state === "reconciling" ? { running: OUTCOME.reconciling } : {}) });
        if (response.code === "APPROVAL_EXPIRED") return onOperation({ ...op, texts: RUN_TEXTS, outcome: EXPIRED(NAME) });
        const created = isObject(response.result) && typeof response.result.created === "string" ? response.result.created : null;
        const { outcome } = stashOutcome("stash-push", response, { oid: created ?? "", selector: "", createdSelector: null });
        onOperation({ ...op, texts: RUN_TEXTS, ...(outcome === undefined ? {} : { outcome }) });
        // The panel is closed now. The selector comes from the reads that `onEnded` starts, so the wait starts before them.
        if (created !== null)
          void createdSelector?.(created).then((selector) => {
            const named = selector === null ? undefined : stashOutcome("stash-push", response, { oid: created, selector: "", createdSelector: selector }).outcome;
            if (named !== undefined) onOutcome?.(op.requestId, named);
          });
      },
    );
    onEnded(ended);
  }

  const plan = shown?.plan ?? null;
  const notes = plan !== null && (plan.submodules || plan.ignoredReplaced > 0);
  const failed = failure?.key === key ? failure.value : null;
  const inTheWay = (failed ?? shown)?.inTheWay ?? null;
  const failureText = failed?.refusal ?? null;
  const notWithStaged = staged ? PANEL.notWithStaged : null;
  const option = (set: (checked: boolean) => void) => (event: ChangeEvent<HTMLInputElement>) => {
    setCheckChanged(false);
    set(event.target.checked);
  };
  return (
    <DockedPanel title={PANEL.heading} icon={Archive02Icon} closeLabel={PANEL.close} primary={{ label: PANEL.stash, reason, quiet: operationRunning, onRun: () => void run() }} opener={opener} onClose={onClose}>
      <div data-slot="stash-panel" className="flex flex-col gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={ids.message}>{PANEL.message}</label>
          <textarea
            ref={field}
            id={ids.message}
            value={message}
            rows={3}
            spellCheck={false}
            aria-describedby={ids.hint}
            aria-invalid={messageReason !== null}
            className="min-h-16 resize-y rounded-sm border border-control-border bg-surface p-2 font-mono"
            onChange={(event) => setMessage(event.target.value)}
          />
          <span id={ids.hint} className="text-muted-text">
            {PANEL.messageHint}
          </span>
        </div>
        <div role="group" aria-label={PANEL.options} className="flex flex-col gap-1">
          <Option label={PANEL.includeUntracked} note={notWithStaged} disabled={staged} checked={includeUntracked} onChange={option(setIncludeUntracked)} />
          <Option label={PANEL.keepIndex} note={notWithStaged} disabled={staged} checked={keepIndex} onChange={option(setKeepIndex)} />
          <Option
            label={PANEL.staged}
            note={staged ? PANEL.stagedNote : null}
            checked={staged}
            onChange={option((checked) => {
              // FR-012: the staged option clears the two others.
              setStaged(checked);
              setIncludeUntracked(false);
              setKeepIndex(false);
            })}
          />
        </div>
        {/* The region stays mounted, so a screen reader reads a changed note (T088). */}
        <div role="status" className={notes || changedNote ? "flex flex-col gap-2" : "sr-only"}>
          {changedNote ? <p>{PANEL.checkChanged}</p> : null}
          {plan?.submodules === true ? <p className="text-muted-text">{PANEL.submodules}</p> : null}
          {plan !== null && plan.ignoredReplaced > 0 ? <p className="text-muted-text">{PANEL.ignoredReplaced(plan.ignoredReplaced)}</p> : null}
        </div>
        {failureText === null ? null : (
          <p role="alert" className="text-removed">
            {failureText}
          </p>
        )}
        {inTheWay === null ? null : <PathList inTheWay={inTheWay} body={PANEL.inTheWayBody} remedy={PANEL.inTheWayRemedy} />}
      </div>
    </DockedPanel>
  );
}
