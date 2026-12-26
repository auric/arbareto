// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useEffect, useRef, useState, type ReactNode } from "react";
import { codeText } from "../app/RepositoryStates";
import type { BridgeResponse, createBridge } from "../bridge";
import { EXPIRED } from "../history/commit-texts";
import { branchName } from "../history/HistoryView";
import { TEXTS as INTEGRATE } from "../integrate/texts";
import { isObject } from "../lib/utils";
import { trackOperation, type StatusOperation } from "../status/OperationStatus";
import { leftRepository, needsTrust, reviewHere, WORKBENCH_TRUST, type AskTrust } from "../trust/ask";
import { DiscardDialog } from "./DiscardDialog";
import { listChanged, type EditorState } from "./editor-state";
import { RebaseEditor, type RangeState, type StartPayload } from "./RebaseEditor";
import { encodingText, endText, RANGE_REFUSAL_TEXTS, reviewRefusalText, TEXTS } from "./texts";

// Feature 023 spec FR-001, FR-022 to FR-024, FR-037, FR-047, plan.md D4, D8, D12. Data-model §6.

type Bridge = ReturnType<typeof createBridge>;
type Target = { repositoryId: string; repositoryGeneration: number };
type Range = Extract<RangeState, { kind: "ready" }>["range"];
export type RebaseRequest = { oid: string; title: string; opener: Element | null };

export type UseRebaseOptions = {
  bridge: Pick<Bridge, "readRebaseRange" | "reviewWorkbench" | "runWorkbench">;
  target(): Target | null;
  worktreeKey: string | null;
  /** The newest status read. A new read can hold another HEAD or another clean fact, so it reads the range again. */
  snapshotId: string | null;
  generation: number;
  /** The full name of the current branch, or null. */
  branch: string | null;
  blockedReason: string | null;
  operationRunning: boolean;
  rowHeight: number;
  textScale: number;
  askTrust?: AskTrust;
  onOperation(op: StatusOperation): void;
  /** The store's `ended("runWorkbench", response)`. */
  onEnded(response: BridgeResponse): void;
};

/** `id` names one opening, so a late answer changes no later opening. `blocked`: a refused read whose fact is not about the branch. */
type Panel = { id: number; base: { oid: string; title: string }; branch: string; opener: Element | null; state: RangeState; running: boolean; stale: boolean; failure: ReactNode; blocked: string | null };
type Leave = { go(): void; stay?(): void };

const reasonOf = (response: BridgeResponse) => (isObject(response.result) && typeof response.result.reason === "string" ? response.result.reason : null);
const isRange = (value: unknown): value is Range => isObject(value) && Array.isArray(value.commits) && typeof value.digest === "string" && isObject(value.head);

/** The text of a refused range read. `about` tells what the refusal states: the branch, the repository, or only this read. */
function rangeRefusal(response: BridgeResponse): { text: string; about: "branch" | "repository" | "read" } {
  const reason = response.code === "OPERATION_IN_PROGRESS" ? response.code : response.code === "WORKBENCH_UNAVAILABLE" ? reasonOf(response) : null;
  if (reason !== null && Object.hasOwn(RANGE_REFUSAL_TEXTS, reason)) return { text: RANGE_REFUSAL_TEXTS[reason as keyof typeof RANGE_REFUSAL_TEXTS], about: reason === "OPERATION_IN_PROGRESS" ? "read" : reason === "invalid-config" || reason === "unknown-operation" ? "repository" : "branch" };
  return { text: needsTrust(response) ? INTEGRATE.trust : INTEGRATE.unavailable("Rebase") + (reason ?? response.code ?? response.state), about: "read" };
}

/** The interactive rebase editor of the open repository: its reads, its start, and the question before its list goes. */
export function useRebase({ bridge, target, worktreeKey, snapshotId, generation, branch, blockedReason, operationRunning, rowHeight, textScale, askTrust, onOperation, onEnded }: UseRebaseOptions): {
  panel: ReactNode;
  overlays: ReactNode;
  /** The caller asks through `guard` first. */
  open(request: RebaseRequest): void;
  /** Runs `go`, or asks first when the list has changes. */
  guard(go: () => void): void;
  /** Another panel takes the dock. A changed list asks first and keeps the dock until then. `undo` closes the other panel after Cancel. */
  yieldDock(undo: () => void): void;
} {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [leave, setLeave] = useState<Leave | null>(null);
  const saved = useRef<EditorState | null>(null);
  const edited = () => saved.current !== null && listChanged(saved.current);
  const shown = useRef<number | null>(null);
  const opened = useRef(0);
  const reads = useRef(0);
  const kept = useRef(true);
  // Another repository shows neither the panel nor the question (001 plan.md "Closing").
  // A service restart clears the key and gives the same worktree a new `repositoryId`, so the panel stays.
  const [shownFor, setShownFor] = useState(worktreeKey);
  if (worktreeKey !== null && shownFor !== worktreeKey) {
    setShownFor(worktreeKey);
    saved.current = null;
    setPanel(null);
    setLeave(null);
  }
  shown.current = panel?.id ?? null;

  const patch = (id: number, next: (p: Panel) => Partial<Panel>) => setPanel((p) => (p === null || p.id !== id ? p : { ...p, ...next(p) }));
  function close() {
    shown.current = null;
    saved.current = null;
    setPanel(null);
    setLeave(null);
  }

  /** `first`: the user waits for this read, so it can ask for trust and its refusal shows. */
  async function read(id: number, base: string, first: boolean) {
    const mine = ++reads.current;
    const response = await reviewHere(target, (t) => bridge.readRebaseRange(t, { base }), first ? WORKBENCH_TRUST["interactive-rebase"] : null, askTrust, () => shown.current === id);
    if (response === null || mine !== reads.current) return;
    const result = response.result;
    if (response.state === "succeeded" && isRange(result)) {
      const name = branchName(result.head.branch);
      return patch(id, (p) => ({ state: { kind: "ready", range: result }, stale: false, blocked: null, branch: edited() ? p.branch : name }));
    }
    const refused = rangeRefusal(response);
    patch(id, (p) => {
      if (p.state.kind !== "ready") return { state: { kind: "refused", text: refused.text } };
      if (refused.about === "read") return {};
      if (!edited()) return { state: { kind: "refused", text: refused.text } };
      // The editor keeps a changed list and shows its stale banner, or the fact as the reason of Start.
      return refused.about === "branch" ? { stale: true } : { blocked: refused.text };
    });
  }

  const running = panel?.running ?? false;
  const readFor = useRef<string | null>(null);
  useEffect(() => {
    if (panel === null || running || snapshotId === null || readFor.current === snapshotId) return;
    readFor.current = snapshotId;
    void read(panel.id, panel.base.oid, false);
  }, [panel?.id, running, snapshotId]);

  const guard = (go: () => void, stay?: () => void) => (edited() ? setLeave({ go, stay }) : go());

  function open({ oid, title, opener }: RebaseRequest) {
    if (branch === null) return;
    const id = ++opened.current;
    readFor.current = snapshotId;
    saved.current = null;
    setPanel({ id, base: { oid, title }, branch: branchName(branch), opener, state: { kind: "loading" }, running: false, stale: false, failure: null, blocked: null });
    void read(id, oid, true);
  }

  async function start(id: number, name: string, payload: StartPayload) {
    const t = target();
    if (t === null || running) return;
    const end = (failure: ReactNode, stale = false) => patch(id, (p) => ({ running: false, failure, stale: stale || p.stale }));
    const isStale = (response: BridgeResponse) => response.code === "STALE_REVIEW" && reasonOf(response) === "range-changed";
    patch(id, () => ({ running: true, failure: null }));
    const review = await reviewHere(target, (now) => bridge.reviewWorkbench(now, payload), WORKBENCH_TRUST["interactive-rebase"], askTrust, () => shown.current === id);
    // The user can leave the editor during the review. Nothing starts then.
    if (shown.current !== id) return;
    const failed = (response: BridgeResponse) => codeText(INTEGRATE.failed("Rebase"), response.code ?? response.state);
    // A restarted service holds no token of this review.
    if (review === null) return end(INTEGRATE.unavailable("Rebase") + "SERVICE_UNAVAILABLE");
    const token = review.state === "succeeded" && isObject(review.result) && typeof review.result.workbenchToken === "string" ? review.result.workbenchToken : null;
    if (token === null) return isStale(review) ? end(null, true) : end(reviewRefusalText(review, payload));
    const texts: StatusOperation["texts"] = [INTEGRATE.runRebase[0], INTEGRATE.runRebase[1], TEXTS.output];
    const response = await trackOperation(
      "runWorkbench",
      undefined,
      (onProgress) => bridge.runWorkbench({ repositoryId: t.repositoryId }, { workbenchToken: token, start: true }, onProgress),
      (op) => {
        const ended = op.response;
        const outcome = ended === null ? null : ended.code === "APPROVAL_EXPIRED" ? EXPIRED(TEXTS.start) : isStale(ended) ? TEXTS.stale : (encodingText(ended) ?? endText(ended.result, name));
        const opens = isObject(ended?.result) && ended.result.outcome === "not-started" && typeof ended.result.outputTail === "string";
        onOperation({ ...op, texts, ...(outcome === null ? {} : { outcome }), ...(opens ? { opens } : {}) });
      },
    );
    // After a service restart, the panel of the same worktree is still there.
    if (leftRepository(target(), t)) return end(failed(response));
    onEnded(response);
    if (isStale(response)) return end(null, true);
    const outcome = isObject(response.result) ? response.result.outcome : undefined;
    // A rebase that did not start keeps the list, so the user can start it again.
    if (outcome === "done" || outcome === "unchanged" || outcome === "stopped") {
      if (shown.current === id) close();
      return;
    }
    end(response.code === "APPROVAL_EXPIRED" ? EXPIRED(TEXTS.start) : (encodingText(response) ?? endText(response.result, name) ?? failed(response)));
  }

  return {
    panel:
      panel === null ? null : (
        <RebaseEditor
          key={panel.id}
          branch={panel.branch}
          base={panel.base}
          state={panel.state}
          running={panel.running}
          stale={panel.stale}
          failure={panel.failure}
          blockedReason={blockedReason ?? panel.blocked}
          operationRunning={operationRunning}
          rowHeight={rowHeight}
          generation={generation}
          textScale={textScale}
          opener={panel.opener}
          onStart={(payload) => void start(panel.id, panel.branch, payload)}
          saved={saved}
          onReload={() => {
            patch(panel.id, () => ({ state: { kind: "loading" }, stale: false, failure: null, blocked: null }));
            void read(panel.id, panel.base.oid, true);
          }}
          onClose={close}
        />
      ),
    overlays:
      leave === null ? null : (
        <DiscardDialog
          body={TEXTS.discardBody}
          // After Discard, the next panel or view takes the focus itself.
          finalFocus={() => (kept.current ? (document.querySelector<HTMLElement>('[data-slot="rebase-main"] [role="listbox"]') ?? true) : false)}
          onCancel={() => {
            kept.current = true;
            setLeave(null);
            leave.stay?.();
          }}
          onDiscard={() => {
            kept.current = false;
            close();
            leave.go();
          }}
        />
      ),
    open,
    guard: (go) => guard(go),
    yieldDock: (undo) => void (panel !== null && guard(close, undo)),
  };
}
