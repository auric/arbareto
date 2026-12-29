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
import { reviewHere, WORKBENCH_TRUST, type AskTrust } from "../trust/ask";
import { stashOutcome, withLock } from "./outcome";
import { fallbackOf, inTheWayOf, inputRefusalOf, PathList, REFUSED_STATES, runRefusalOf, type InTheWay } from "./StashActions";
import { OUTCOME, PANEL, RUN_TEXTS as RUNS } from "./texts";

// Feature 015 spec FR-003, FR-011 to FR-013, FR-037, plan.md D4, D10 "Stash panel", D11, M4; data-model §5, §6, §7.

export type StashPanelProps = {
  bridge: Pick<ReturnType<typeof createBridge>, "reviewWorkbench" | "runWorkbench">;
  target: { repositoryId: string; repositoryGeneration: number } | null;
  /** The repository that is open now. */
  liveTarget(): { repositoryId: string; repositoryGeneration: number } | null;
  /** The workbench reason that blocks every mutation, or null. */
  blockedReason: string | null;
  /** True while a mutation runs. Plan D15 running rule: the reason then shows only in the tooltip and the accessible description. */
  operationRunning: boolean;
  /** Reports the run to the status bar (`StatusOperation` kind `runWorkbench`) with the plan.md "Texts" outcome. */
  onOperation(op: StatusOperation): void;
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
          : withLock(response, refusalText(response, "", ["stash", NAME]));
  return { token, plan, refusal, inTheWay: null };
}

/** Plan.md D10 (T088): the plan facts that the panel notes show. In-the-way paths come only with a refusal, which gives no token. */
const samePlan = (a: Plan | null, b: Plan | null) => a === b || (a !== null && b !== null && a.submodules === b.submodules && a.ignoredReplaced === b.ignoredReplaced);
/** The panel and status bar text of a refused run: the expired and stale texts, else the review mapping. */
const refusalOf = (response: BridgeResponse) => runRefusalOf(response, NAME) ?? reviewOf(response).refusal;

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

/** The docked Stash panel. Stash runs the token of the shown review with the message (plan.md D10, 0.1.8 flow). */
export function StashPanel({ bridge, target, liveTarget, blockedReason, operationRunning, onOperation, onEnded, opener, onClose, askTrust }: StashPanelProps) {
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
  // Plan.md D10 0.1.8 flow: a pending run locks the options. A `message-size` refusal of the run shows at the field.
  const [pending, setPending] = useState(false);
  const [fieldRefusal, setFieldRefusal] = useState<string | null>(null);
  // A refused run sends a new open review.
  const [round, setRound] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null);
  const ids = { message: useId(), hint: useId(), refusal: useId() };
  useLayoutEffect(() => field.current?.focus(), []);
  // Close and Esc unmount the panel. A sent run goes on, and no fallback starts (D-2 (a)).
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  // The open review sends no message, so typing sends no review. Stash sends the message.
  const payload: Push = { action: "stash-push", message: null, includeUntracked, keepIndex, staged };
  const key = JSON.stringify(payload);
  const send = (p: Push) => reviewHere(liveTarget, (t) => bridge.reviewWorkbench(t, p), WORKBENCH_TRUST["stash-push"], askTrust, () => alive.current);
  // Latest wins: each option change sends one review, and an older response is dropped.
  const seq = useRef(0);
  const latest = useRef(send);
  latest.current = send;
  const repositoryId = target?.repositoryId ?? null;
  const generation = target?.repositoryGeneration ?? null;
  useEffect(() => {
    const mine = ++seq.current;
    void latest.current(JSON.parse(key) as Push).then((response) => {
      if (response !== null && mine === seq.current) setReview({ key, value: reviewOf(response) });
    });
  }, [key, repositoryId, generation, round]);

  const shown = review?.key === key ? review.value : null;
  const messageReason = new TextEncoder().encode(message).length > MERGE_MESSAGE_BYTES ? PANEL["message-size"] : null;
  const reason = blockedReason ?? (shown === null ? INTEGRATE.pending : (shown.refusal ?? messageReason));
  // T-1 asks for another press, so it shows only while Stash can run.
  const changedNote = checkChanged && reason === null;

  // One Stash at a time: a second press during the run sends nothing.
  const busy = useRef(false);
  async function run() {
    const token = shown?.token ?? null;
    if (busy.current || token === null || target === null) return;
    busy.current = true;
    setPending(true);
    setFailure(null);
    setCheckChanged(false);
    setFieldRefusal(null);
    const t = target;
    const input = BLANK.test(message) ? null : message;
    const runWith = (workbenchToken: string, onProgress: Parameters<typeof bridge.runWorkbench>[2]) => bridge.runWorkbench({ repositoryId: t.repositoryId }, { workbenchToken, start: true, message: input }, onProgress);
    let closed = false;
    const close = () => {
      if (closed || !alive.current) return;
      closed = true;
      onClose();
    };
    // Set when the one fallback stops before its run.
    let stopped: (() => void) | null = null;
    const ended = await trackOperation(
      "runWorkbench",
      undefined,
      async (onProgress) => {
        const first = await runWith(token, onProgress);
        if (!fallbackOf(first) || !alive.current) return first;
        // The fallback review owns the panel, so a pending open review shows nothing.
        seq.current++;
        const fresh = await send(payload);
        if (fresh === null || !alive.current) return first;
        const again = reviewOf(fresh);
        if (again.token === null) {
          stopped = () => setFailure({ key, value: again });
          return first;
        }
        setReview({ key, value: again });
        if (!samePlan(again.plan, shown?.plan ?? null)) {
          stopped = () => setCheckChanged(true);
          return first;
        }
        return runWith(again.token, onProgress);
      },
      (op) => {
        // Close rule: the first `stash-push` progress event, or a terminal state other than a refusal.
        if (op.progress?.phase === "stash-push") close();
        const response = op.response;
        if (response === null) return onOperation({ ...op, texts: RUN_TEXTS, ...(op.progress?.state === "reconciling" ? { running: OUTCOME.reconciling } : {}) });
        if (!REFUSED_STATES.includes(response.state)) close();
        const { outcome } = stashOutcome("stash-push", response, { oid: "", selector: "" });
        const told = outcome ?? (REFUSED_STATES.includes(response.state) ? (refusalOf(response) ?? undefined) : undefined);
        onOperation({ ...op, texts: RUN_TEXTS, ...(told === undefined ? {} : { outcome: told }) });
      },
    );
    busy.current = false;
    onEnded(ended);
    if (!alive.current) return;
    setPending(false);
    if (!REFUSED_STATES.includes(ended.state)) return;
    const end = stopped as (() => void) | null;
    if (end !== null) return end();
    // Contract Δ3 "Run input" rule 6: the token stays unused, so the shown review stays.
    if (inputRefusalOf(ended) === "message-size") return setFieldRefusal(PANEL["message-size"]);
    setFailure({ key, value: { token: null, plan: null, refusal: refusalOf(ended), inTheWay: inTheWayOf(ended) } });
    setRound((r) => r + 1);
  }

  const plan = shown?.plan ?? null;
  const notes = plan !== null && (plan.submodules || plan.ignoredReplaced > 0);
  const failed = failure?.key === key ? failure.value : null;
  const inTheWay = (failed ?? shown)?.inTheWay ?? null;
  const failureText = failed?.refusal ?? null;
  const notWithStaged = staged ? PANEL.notWithStaged : null;
  const option = (set: (checked: boolean) => void) => (event: ChangeEvent<HTMLInputElement>) => {
    setCheckChanged(false);
    setFieldRefusal(null);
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
            aria-describedby={fieldRefusal === null ? ids.hint : `${ids.hint} ${ids.refusal}`}
            aria-invalid={messageReason !== null || fieldRefusal !== null}
            className="min-h-16 resize-y rounded-sm border border-control-border bg-surface p-2 font-mono"
            onChange={(event) => {
              setFieldRefusal(null);
              setMessage(event.target.value);
            }}
          />
          <span id={ids.hint} className="text-muted-text">
            {PANEL.messageHint}
          </span>
          {fieldRefusal === null ? null : (
            <span id={ids.refusal} role="alert" className="text-removed">
              {fieldRefusal}
            </span>
          )}
        </div>
        <div role="group" aria-label={PANEL.options} className="flex flex-col gap-1">
          <Option label={PANEL.includeUntracked} note={notWithStaged} disabled={staged || pending} checked={includeUntracked} onChange={option(setIncludeUntracked)} />
          <Option label={PANEL.keepIndex} note={notWithStaged} disabled={staged || pending} checked={keepIndex} onChange={option(setKeepIndex)} />
          <Option
            label={PANEL.staged}
            note={staged ? PANEL.stagedNote : null}
            disabled={pending}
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
