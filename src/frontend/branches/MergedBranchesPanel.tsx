// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Delete02Icon } from "@hugeicons/core-free-icons";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { z } from "zod";
import type { Phase, ProgressEvent, ReviewWorkbenchResult } from "../../contracts/envelope";
import type { BridgeResponse, createBridge } from "../bridge";
import { AlertConfirm } from "../changes/RevertConfirm";
import { DockedPanel } from "../components/docked-panel";
import { RUNNING_REASON } from "../components/running-tooltip";
import { isObject } from "../lib/utils";
import { shortRef } from "../refs/ReferencesSidebar";
import { shortId, trackOperation, type StatusOperation } from "../status/OperationStatus";
import { reviewWithTrust, WORKBENCH_TRUST, type AskTrust } from "../trust/ask";
import { MERGED, OUTCOME, REASONS, refusalText } from "./texts";

// Feature 017 spec FR-030 to FR-039, plan.md D5 and D12 (G20, G31 to G36, G31a, G31b, G33a to G33e, G34a, G34b, G35a), data-model §3, board B3.

type Target = { repositoryId: string; repositoryGeneration: number };
export type MergedPlan = Extract<z.infer<typeof ReviewWorkbenchResult>, { action: "delete-merged-branches" }>["plan"];

// Plan.md D5 progress G34a, feature 017 contract Δ2: one counted event follows each deleted branch.
const DELETE_PHASE: Phase = "delete-merged-branches";

/** The G34a counters of a progress event, or null when the event carries no such phase. */
export function deleteProgress(event: ProgressEvent | null): { i: number; n: number } | null {
  if (event === null || event.phase !== DELETE_PHASE) return null;
  const { branchIndex: i, branchCount: n } = event.counters;
  return i === undefined || n === undefined ? null : { i, n };
}

export type MergedBranchesPanelProps = {
  /** The local or remote-tracking branch that holds the listed tips. `name` is its short name. */
  branch: { ref: string; name: string };
  bridge: Pick<ReturnType<typeof createBridge>, "reviewWorkbench" | "runWorkbench">;
  target(): Target | null;
  /** Each new value reads the rows again, such as the newest `readRefs.refsDigest`. */
  readKey: string | null;
  blockedReason: string | null;
  operationRunning: boolean;
  onOperation(op: StatusOperation): void;
  onEnded(response: BridgeResponse): void;
  opener?: Element | null;
  onClose(): void;
  askTrust?: AskTrust;
};

type Review = { plan: MergedPlan | null; token: string | null; error: string | null; stale: boolean };
type Outcome = { line: string; lists: { deleted: string[]; failed: string[]; untouched: string[] } | null };

const short = (ref: string) => shortRef(ref);

function reviewOf(response: BridgeResponse, name: string): Review {
  const r = isObject(response.result) ? response.result : {};
  const plan = response.state === "succeeded" && isObject(r.plan) ? (r.plan as MergedPlan) : null;
  if (plan !== null) return { plan, token: typeof r.workbenchToken === "string" ? r.workbenchToken : null, error: null, stale: false };
  // Spec FR-033: more rows than the bound refuse with the limit.
  const error = response.code === "WORKBENCH_UNAVAILABLE" && r.reason === "limit" ? MERGED.limit : refusalText(response, name);
  return { plan: null, token: null, error, stale: response.code === "STALE_REVIEW" };
}

/** Spec FR-035 and G36: the target, else the first checked branch, whose object ID differs from the shown plan. Null: no named move. */
function movedOf(shown: MergedPlan, fresh: MergedPlan, checked: readonly string[], name: string): string | null {
  if (fresh.targetOid !== shown.targetOid) return name;
  const oids = new Map(fresh.rows.map((row) => [row.ref, row.oid]));
  const before = new Map(shown.rows.map((row) => [row.ref, row.oid]));
  const moved = checked.find((ref) => oids.has(ref) && oids.get(ref) !== before.get(ref));
  return moved === undefined ? null : short(moved);
}

/** Spec FR-036 and FR-039, plan.md D5 outcome. Null: the response holds no run result. */
function outcomeOf(response: BridgeResponse): Outcome | null {
  const r = isObject(response.result) ? response.result : {};
  if (r.action !== "delete-merged-branches" || !Array.isArray(r.deleted) || !Array.isArray(r.untouched)) return null;
  const deleted = (r.deleted as string[]).map(short);
  const untouched = (r.untouched as string[]).map(short);
  const failed = isObject(r.failed) && typeof r.failed.ref === "string" && typeof r.failed.reason === "string" ? { ref: short(r.failed.ref), reason: r.failed.reason } : null;
  const lists = { deleted, failed: failed === null ? [] : [failed.ref], untouched };
  // Contract `MergedFailed`: the reason has no D12 text, so the code shows.
  if (failed !== null) return { line: MERGED.stopped(failed.ref, failed.reason, untouched.length), lists };
  // merged-branches.ts `run`: `failed` is null after a Cancel stop or a full run. outcome.ts gives a Cancel stop `canceled` or `failed-with-effects`.
  if (response.state === "canceled" || response.state === "failed-with-effects") return { line: MERGED.canceled(deleted.length, untouched.length), lists };
  return { line: MERGED.deleted(deleted.length), lists: untouched.length === 0 ? null : lists };
}

export function MergedBranchesPanel(props: MergedBranchesPanelProps) {
  const { branch, bridge, target, readKey, blockedReason, operationRunning, onOperation, onEnded, opener, onClose, askTrust } = props;
  const name = branch.name;
  const [review, setReview] = useState<Review | null>(null);
  const [epoch, setEpoch] = useState(0);
  // The user's check changes by ref. A fresh review keeps them.
  const [checks, setChecks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [confirm, setConfirm] = useState<{ token: string; refs: string[] } | null>(null);
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [focusRow, setFocusRow] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const latest = useRef({ target, askTrust });
  latest.current = { target, askTrust };
  const repositoryId = target()?.repositoryId ?? null;

  const send = (payload: Parameters<MergedBranchesPanelProps["bridge"]["reviewWorkbench"]>[1]) => {
    const t = latest.current.target();
    return t === null ? null : reviewWithTrust(() => bridge.reviewWorkbench(latest.current.target() ?? t, payload), WORKBENCH_TRUST["delete-merged-branches"], latest.current.askTrust);
  };

  // Plan.md D5: the open review gives the rows and no token. The newest request wins.
  useEffect(() => {
    const mine = ++seq.current;
    void send({ action: "delete-merged-branches", target: branch.ref })?.then((response) => {
      if (mine === seq.current) setReview(reviewOf(response, name));
    });
    // `send` reads the newest target and trust callback through a ref.
  }, [bridge, repositoryId, branch.ref, name, readKey, epoch]);

  const plan = review?.plan ?? null;
  const rows = plan?.rows ?? [];
  // The panel takes the focus on open. The first row takes it from the panel when the rows arrive.
  useLayoutEffect(() => body.current?.focus(), []);
  const hasRows = rows.length > 0;
  useEffect(() => {
    if (hasRows && document.activeElement === body.current) list.current?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.focus();
  }, [hasRows]);
  const isChecked = (row: MergedPlan["rows"][number]) => row.available && (checks.get(row.ref) ?? row.checked);
  const checked = rows.filter(isChecked).map((row) => row.ref);
  const empty = plan !== null && rows.length === 0;
  const reason = running ? RUNNING_REASON : (blockedReason ?? (review === null ? MERGED.reading : (review.error ?? (empty ? MERGED.none(name) : checked.length === 0 ? MERGED.noneChecked : null))));

  /** G36 from a fresh open review, when a stale refusal names no ref. */
  async function staleLine(shown: MergedPlan, refs: string[]): Promise<string | null> {
    const response = await send({ action: "delete-merged-branches", target: branch.ref });
    if (response === null) return null;
    const fresh = reviewOf(response, name);
    setReview(fresh);
    const moved = fresh.plan === null ? null : movedOf(shown, fresh.plan, refs, name);
    return moved === null ? null : MERGED.moved(moved);
  }

  async function open() {
    if (plan === null) return;
    const refs = checked;
    setRunning(true);
    setOutcome(null);
    const response = await send({ action: "delete-merged-branches", target: branch.ref, branches: refs });
    if (response === null) return setRunning(false);
    const again = reviewOf(response, name);
    if (again.token === null || again.plan === null) {
      const line = again.stale ? await staleLine(plan, refs) : null;
      setRunning(false);
      return setOutcome({ line: line ?? again.error ?? refusalText(response, name), lists: null });
    }
    setRunning(false);
    const moved = movedOf(plan, again.plan, refs, name);
    if (moved !== null) {
      setReview({ ...again, token: null });
      return setOutcome({ line: MERGED.moved(moved), lists: null });
    }
    setConfirm({ token: again.token, refs });
  }

  async function run(token: string, refs: string[]) {
    const t = target();
    if (t === null || plan === null) return;
    setConfirm(null);
    setRunning(true);
    setOutcome(null);
    const texts: [string, string, string] = [MERGED.confirm, MERGED.confirm, `${MERGED.confirm} details`];
    // Each Git step sends its own `branch` event without counters, so the last counted event stays.
    let step: { i: number; n: number } | null = null;
    const response = await trackOperation(
      "runWorkbench",
      undefined,
      (onProgress) => bridge.runWorkbench({ repositoryId: t.repositoryId }, { workbenchToken: token, start: true }, onProgress),
      (op) => {
        if (op.response !== null) {
          const done = outcomeOf(op.response);
          return onOperation({ ...op, texts, ...(done === null ? {} : { outcome: done.line }) });
        }
        step = deleteProgress(op.progress) ?? step;
        onOperation({ ...op, texts, ...(step === null ? {} : { running: MERGED.progress(step.i, step.n) }) });
      },
    );
    onEnded(response);
    const done = outcomeOf(response);
    const line = done !== null ? null : response.code === "STALE_REVIEW" ? await staleLine(plan, refs) : null;
    setRunning(false);
    // Only a rejected run did not start. Any other run without its lists states its code.
    const failed = response.state === "rejected" ? refusalText(response, name) : OUTCOME.failed(MERGED.confirm, response.code ?? response.state);
    setOutcome(done ?? { line: line ?? failed, lists: null });
    setEpoch((e) => e + 1);
  }

  function rove(event: KeyboardEvent) {
    const to = event.key === "ArrowDown" ? focusRow + 1 : event.key === "ArrowUp" ? focusRow - 1 : event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : null;
    if (to === null || rows.length === 0) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(rows.length - 1, to));
    setFocusRow(next);
    list.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[next]?.focus();
  }

  const at = Math.min(focusRow, Math.max(rows.length - 1, 0));
  return (
    <>
      <DockedPanel
        title={MERGED.title(name)}
        icon={Delete02Icon}
        closeLabel={MERGED.close}
        cancelLabel={MERGED.close}
        primary={{ label: MERGED.open, reason, quiet: running || operationRunning, onRun: () => void open() }}
        opener={opener}
        onClose={onClose}
      >
        <div ref={body} tabIndex={-1} data-slot="merged-panel" className="flex flex-col gap-2 outline-none">
          {review === null ? <p role="status">{MERGED.reading}</p> : null}
          {review?.error != null ? <p role="alert">{review.error}</p> : null}
          {empty ? <p>{MERGED.none(name)}</p> : null}
          {outcome === null ? null : <OutcomeNotice outcome={outcome} />}
          {rows.length === 0 ? null : (
            <div ref={list} role="group" aria-label={MERGED.title(name)} className="flex flex-col" onKeyDown={rove}>
              {rows.map((row, i) => {
                const note = row.reason !== null ? (REASONS[row.reason]?.({ worktree: row.worktree }, short(row.ref)) ?? row.reason) : row.defaultOf !== null ? MERGED.defaultOf(row.defaultOf) : null;
                const noteId = `${row.ref}-note`;
                return (
                  <label key={row.ref} className="list-row flex min-w-0 items-start gap-2 px-2 py-0.5">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      tabIndex={i === at ? 0 : -1}
                      checked={isChecked(row)}
                      // An unavailable row stays focusable, so the keyboard reaches its reason.
                      aria-disabled={row.available ? undefined : true}
                      aria-describedby={note === null ? undefined : noteId}
                      onFocus={() => setFocusRow(i)}
                      onChange={(event) => (row.available ? setChecks((m) => new Map(m).set(row.ref, event.target.checked)) : undefined)}
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="[overflow-wrap:anywhere]">{short(row.ref)}</span>
                      {note === null ? null : (
                        <span id={noteId} className="text-muted-text [overflow-wrap:anywhere]">
                          {note}
                        </span>
                      )}
                    </span>
                    <code className="shrink-0 text-muted-text">{shortId(row.oid)}</code>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      </DockedPanel>
      {/* The dialog sits outside the panel tree, so its keys never reach the panel keys. */}
      {confirm === null ? null : (
        <AlertConfirm
          title={MERGED.confirmTitle(confirm.refs.length)}
          body={MERGED.remotesStay}
          paths={null}
          more={null}
          notices={[]}
          button={MERGED.confirm}
          noUndo={false}
          onConfirm={() => void run(confirm.token, confirm.refs)}
          onCancel={() => setConfirm(null)}
        >
          <ul className="max-h-[360px] overflow-y-auto rounded-sm border border-divider bg-canvas px-2 py-1.5 font-mono select-text">
            {confirm.refs.map((ref) => (
              <li key={ref} className="[overflow-wrap:anywhere]">
                {short(ref)}
              </li>
            ))}
          </ul>
        </AlertConfirm>
      )}
    </>
  );
}

function OutcomeNotice({ outcome }: { outcome: Outcome }): ReactNode {
  const { lists } = outcome;
  return (
    <div role="status" className="flex flex-col gap-1">
      <p className="[overflow-wrap:anywhere]">{outcome.line}</p>
      {lists === null ? null : (
        <div className="grid grid-cols-3 gap-2">
          {(["deleted", "failed", "untouched"] as const).map((key) => (
            <section key={key} aria-label={MERGED.headings[key]}>
              <h3 className="font-semibold">{MERGED.headings[key]}</h3>
              <ul>
                {lists[key].map((name) => (
                  <li key={name} className="[overflow-wrap:anywhere]">
                    {name}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
