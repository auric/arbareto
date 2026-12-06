// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Archive02Icon } from "@hugeicons/core-free-icons";
import { useEffect, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { MERGE_MESSAGE_BYTES } from "../../contracts/limits";
import type { BridgeResponse, createBridge } from "../bridge";
import { refusalText } from "../branches/texts";
import { DockedPanel } from "../components/docked-panel";
import { EXPIRED } from "../history/commit-texts";
import { TEXTS as INTEGRATE } from "../integrate/texts";
import { isObject } from "../lib/utils";
import { trackOperation, type StatusOperation } from "../status/OperationStatus";
import { reviewWithTrust, WORKBENCH_TRUST, type AskTrust } from "../trust/ask";
import { stashOutcome } from "./outcome";
import { OUTCOME, PANEL, REFUSAL, RUN_NAMES } from "./texts";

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
  /** Plan.md D4: the `%gd` of an entry in the last `readStashes` result, or null. Task T059 gives the list. */
  selectorOf?(oid: string): string | null;
  /** The store's `ended("runWorkbench", response)`. */
  onEnded(response: BridgeResponse): void;
  /** The control that opened the panel. Close returns the focus to it. */
  opener?: Element | null;
  onClose(): void;
  askTrust?: AskTrust;
};

type Push = { action: "stash-push"; message: string | null; includeUntracked: boolean; keepIndex: boolean; staged: boolean };
type Plan = { submodules: boolean; ignoredReplaced: number };
type Review = { token: string | null; plan: Plan | null; refusal: string | null; inTheWay: { paths: string[]; more: number } | null };

const BLANK = /^[ \t\n\r]*$/;
const NAME = RUN_NAMES["stash-push"];
const RUN_TEXTS: [string, string, string] = [NAME, NAME, `${NAME} details`];
const REASONS: Record<string, string> = { "nothing-to-stash": PANEL["nothing-to-stash"], "nothing-staged": PANEL["nothing-staged"], unborn: PANEL.unborn, "message-size": PANEL["message-size"] };

function reviewOf(response: BridgeResponse): Review {
  const r = isObject(response.result) ? response.result : {};
  const token = response.state === "succeeded" && typeof r.workbenchToken === "string" ? r.workbenchToken : null;
  // The `nothing-to-stash` refusal carries the plan too (data-model §6, O-20).
  const plan = isObject(r.plan) && typeof r.plan.submodules === "boolean" && typeof r.plan.ignoredReplaced === "number" ? { submodules: r.plan.submodules, ignoredReplaced: r.plan.ignoredReplaced } : null;
  if (token !== null) return { token, plan, refusal: null, inTheWay: null };
  if (response.code === "UNTRACKED_IN_WAY" && Array.isArray(r.paths)) {
    return { token, plan, refusal: PANEL.inTheWaySummary, inTheWay: { paths: r.paths.filter((p): p is string => typeof p === "string"), more: typeof r.more === "number" ? r.more : 0 } };
  }
  const reason = typeof r.reason === "string" ? r.reason : null;
  const refusal =
    response.code === "TRUST_REQUIRED" || response.code === "TRUST_CHANGED"
      ? INTEGRATE.trust
      : response.code === "OPERATION_IN_PROGRESS"
        ? INTEGRATE.operationInProgress
        : response.code === "WORKBENCH_UNAVAILABLE" && reason !== null && Object.hasOwn(REASONS, reason)
          ? REASONS[reason]!
          : refusalText(response, "");
  return { token, plan, refusal, inTheWay: null };
}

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

/** The docked Stash panel. The panel is the confirmation: Stash reviews again and runs at once (plan.md D10). */
export function StashPanel({ bridge, target, blockedReason, operationRunning, onOperation, onEnded, opener, onClose, askTrust, selectorOf }: StashPanelProps) {
  // FR-011: every open mounts a new panel, so the field and the check boxes start cleared.
  const [message, setMessage] = useState("");
  const [includeUntracked, setIncludeUntracked] = useState(false);
  const [keepIndex, setKeepIndex] = useState(false);
  const [staged, setStaged] = useState(false);
  const [review, setReview] = useState<{ key: string; value: Review } | null>(null);
  // A refused Stash review shows apart from the open review, so Stash stays available for the next try.
  const [failure, setFailure] = useState<Review | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const ids = { message: useId(), hint: useId(), paths: useId() };
  useLayoutEffect(() => field.current?.focus(), []);

  // The open review sends no message, so typing sends no review. Stash sends the message.
  const payload: Push = { action: "stash-push", message: null, includeUntracked, keepIndex, staged };
  const key = JSON.stringify(payload);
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

  // One Stash at a time: a second Ctrl+Enter during the review sends nothing.
  const busy = useRef(false);
  async function run() {
    if (busy.current) return;
    busy.current = true;
    setFailure(null);
    const response = await send({ ...payload, message: BLANK.test(message) ? null : message });
    busy.current = false;
    if (response === null) return;
    const again = reviewOf(response);
    if (again.token === null) return setFailure(again);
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
        const { outcome } = stashOutcome("stash-push", response, { oid: created ?? "", selector: "", createdSelector: created === null ? null : (selectorOf?.(created) ?? null) });
        onOperation({ ...op, texts: RUN_TEXTS, ...(outcome === undefined ? {} : { outcome }) });
      },
    );
    onEnded(ended);
  }

  const plan = shown?.plan ?? null;
  const inTheWay = (failure ?? shown)?.inTheWay ?? null;
  const failureText = failure?.refusal ?? null;
  const notWithStaged = staged ? PANEL.notWithStaged : null;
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
          <Option label={PANEL.includeUntracked} note={notWithStaged} disabled={staged} checked={includeUntracked} onChange={(event) => setIncludeUntracked(event.target.checked)} />
          <Option label={PANEL.keepIndex} note={notWithStaged} disabled={staged} checked={keepIndex} onChange={(event) => setKeepIndex(event.target.checked)} />
          <Option
            label={PANEL.staged}
            note={staged ? PANEL.stagedNote : null}
            checked={staged}
            onChange={(event) => {
              // FR-012: the staged option clears the two others.
              setStaged(event.target.checked);
              setIncludeUntracked(false);
              setKeepIndex(false);
            }}
          />
        </div>
        {plan?.submodules === true ? <p className="text-muted-text">{PANEL.submodules}</p> : null}
        {plan !== null && plan.ignoredReplaced > 0 ? <p className="text-muted-text">{PANEL.ignoredReplaced(plan.ignoredReplaced)}</p> : null}
        {failureText === null ? null : (
          <p role="alert" className="text-removed">
            {failureText}
          </p>
        )}
        {inTheWay === null ? null : (
          <div className="flex flex-col gap-1">
            <p id={ids.paths}>{PANEL.inTheWayBody}</p>
            <ul aria-labelledby={ids.paths} className="font-mono">
              {inTheWay.paths.map((path) => (
                <li key={path}>{path}</li>
              ))}
            </ul>
            {inTheWay.more === 0 ? null : <p>{REFUSAL.more(inTheWay.more)}</p>}
            <p>{PANEL.inTheWayRemedy}</p>
          </div>
        )}
      </div>
    </DockedPanel>
  );
}
