// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useRef, useState } from "react";
import type { SubmoduleManageReason, SubmoduleSyncRow } from "../../contracts/submodules";
import type { BridgeResponse, createBridge, ProgressEvent } from "../bridge";
import { RUNNING_REASON } from "../components/running-tooltip";
import { isObject } from "../lib/utils";
import { trackOperation, type StatusOperation } from "../status/OperationStatus";
import { reviewHere, WORKBENCH_TRUST, type AskTrust } from "../trust/ask";
import { AddSubmodulePanel, type AddPhase, type AddRefusal, type AddRequest } from "./AddSubmodulePanel";
import { addOutcome, initOutcome, leftoversOutcome, leftoversRefusal, refusalLine, removeOutcome, syncOutcome, type LeftoversTarget, type ManageLine } from "./lines";
import { InitConfirm, LeftoversConfirm, RemoveConfirm, SyncConfirm, type InitPlan, type LeftoversPlan, type RemovePlan } from "./SubmoduleConfirm";
import { fieldOf, S } from "./texts";

// Feature 025 plan.md D2 to D7 and "UI states": each action reviews, shows its confirmation, runs one token, and gives a line in the group.

type Bridge = Pick<ReturnType<typeof createBridge>, "reviewWorkbench" | "runWorkbench">;
type Target = { repositoryId: string; repositoryGeneration: number };
type Payload = Parameters<Bridge["reviewWorkbench"]>[1];
type RunAction = "submodule-add" | "submodule-sync" | "submodule-init" | "submodule-remove" | "submodule-leftovers";
/** `name` is the `.gitmodules` name of the list row, or null for a row with no plan row. */
export type ManageRow = { path: string; name: string | null };

/** The close prompt names of `close.rs` (plan.md "Texts" `closeNames`). */
const NAMES: Record<RunAction, string> = { "submodule-add": "Add submodule", "submodule-sync": "Synchronize submodule URLs", "submodule-init": "Initialize submodule", "submodule-remove": "Remove submodule", "submodule-leftovers": "Remove leftovers" };

export type SubmoduleManageOptions = {
  bridge: Bridge;
  target(): Target | null;
  repositoryId: string | null;
  askTrust?: AskTrust;
  /** The reason that blocks every mutation, or null. */
  blockedReason: string | null;
  /** True while a mutation runs. */
  running: boolean;
  onOperation(op: StatusOperation): void;
  onEnded(response: BridgeResponse): void;
  /** A done Add whose submodule has nested submodules (spec FR-017). */
  onNested(added: { repositoryId: string; path: string }): void;
  /** Shows the History view, whose dock holds the Add submodule panel. */
  onDock(): void;
  /** The Cancel request of the status bar. Cancel and Close of the running add use it. */
  onCancel(): void;
};

type Overlay =
  | { kind: "remove"; row: ManageRow; plan: RemovePlan; token: string }
  | { kind: "sync"; path: string | null; rows: SubmoduleSyncRow[]; token: string }
  | { kind: "init"; row: ManageRow; plan: InitPlan; token: string }
  | { kind: "leftovers"; target: LeftoversTarget; plan: LeftoversPlan; token: string };

const reviewedOf = (response: BridgeResponse): { token: string; plan: Record<string, unknown> } | null => {
  const r = isObject(response.result) ? response.result : {};
  return response.state === "succeeded" && typeof r.workbenchToken === "string" && isObject(r.plan) ? { token: r.workbenchToken, plan: r.plan } : null;
};
const counter = (event: ProgressEvent | null, name: string) => event?.counters[name];

export function useSubmoduleManage({ bridge, target, repositoryId, askTrust, blockedReason, running, onOperation, onEnded, onNested, onDock, onCancel }: SubmoduleManageOptions) {
  const [add, setAdd] = useState<{ repositoryId: string; opener: Element | null; phase: AddPhase; refusal: AddRefusal | null } | null>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [lines, setLines] = useState<readonly ManageLine[]>([]);
  const seq = useRef(0);
  const busy = useRef(false);
  const [shownFor, setShownFor] = useState(repositoryId);
  if (shownFor !== repositoryId) {
    setShownFor(repositoryId);
    seq.current++;
    setAdd(null);
    setOverlay(null);
    setLines([]);
  }

  // Latest wins: a newer review or another repository drops the pending response.
  async function review(payload: Payload): Promise<BridgeResponse | null> {
    if (target() === null) return null;
    const mine = ++seq.current;
    const response = await reviewHere(target, (t) => bridge.reviewWorkbench(t, payload), WORKBENCH_TRUST[payload.action], askTrust, () => mine === seq.current);
    return mine === seq.current && target() !== null ? response : null;
  }

  async function run(token: string, action: RunAction, runningText: (event: ProgressEvent | null) => string | undefined, conclude: (response: BridgeResponse) => ManageLine, onProgress?: (event: ProgressEvent) => void) {
    const t = target();
    if (t === null || busy.current) return null;
    busy.current = true;
    try {
      const name = NAMES[action];
      const texts: [string, string, string] = [name, name, `${name} details`];
      let line: ManageLine | null = null;
      const response = await trackOperation(
        "runWorkbench",
        undefined,
        (progress) =>
          bridge.runWorkbench({ repositoryId: t.repositoryId }, { workbenchToken: token, start: true }, (event) => {
            onProgress?.(event);
            progress(event);
          }),
        (op) => {
          if (op.response === null) return onOperation({ ...op, texts, running: runningText(op.progress) });
          line = conclude(op.response);
          onOperation({ ...op, texts, outcome: line.text });
        },
      );
      onEnded(response);
      // A linked worktree of the same repository can open during the run.
      if (line !== null && target()?.repositoryId === t.repositoryId) setLines([line]);
      return response;
    } finally {
      busy.current = false;
    }
  }

  // ---- Add (plan.md D3, board M2) ----

  function startAdd(opener: Element | null) {
    if (repositoryId === null) return;
    onDock();
    setAdd({ repositoryId, opener, phase: { kind: "idle" }, refusal: null });
  }
  /** A close during the review drops that review. Another review keeps its number. */
  function closeAdd() {
    if (add?.phase.kind === "checking") seq.current++;
    setAdd(null);
  }
  async function submitAdd(request: AddRequest) {
    if (busy.current) return;
    // Another repository or worktree can open its own panel during the run.
    const setOwn = (next: (a: NonNullable<typeof add>) => typeof add) => setAdd((a) => (a === null || a.repositoryId !== repositoryId ? a : next(a)));
    setLines([]);
    const checking: AddPhase = { kind: "checking" };
    setOwn((a) => ({ ...a, phase: checking, refusal: null }));
    const response = await review({ action: "submodule-add", url: request.url, path: request.path, branch: request.branch });
    if (response === null) return setOwn((a) => (a.phase === checking ? { ...a, phase: { kind: "idle" } } : a));
    const reviewed = reviewedOf(response);
    if (reviewed === null || typeof reviewed.plan.storedRepository !== "string") {
      const reason = isObject(response.result) && typeof response.result.reason === "string" ? (response.result.reason as SubmoduleManageReason) : null;
      const refusal = { field: reason === null || response.code !== "UNSUPPORTED_SUBMODULE" ? null : fieldOf(reason), text: refusalLine(response, null) };
      return setOwn((a) => ({ ...a, phase: { kind: "idle" }, refusal }));
    }
    const stored = reviewed.plan.storedRepository;
    const runningPhase = (percent: number | null): AddPhase => ({ kind: "running", path: request.path, percent });
    setOwn((a) => ({ ...a, phase: runningPhase(null) }));
    const done = await run(
      reviewed.token,
      "submodule-add",
      () => S.adding(request.path),
      (r) => addOutcome(request.path, stored, r, reviewed.token),
      (event) => {
        const percent = counter(event, "percent");
        if (percent !== undefined) setOwn((a) => ({ ...a, phase: runningPhase(percent) }));
      },
    );
    const added = done !== null && isObject(done.result) && done.result.added === true;
    if (added && repositoryId !== null && isObject(done.result) && done.result.nested === true) onNested({ repositoryId, path: request.path });
    // Plan.md "UI states": a done add closes the panel. A failed or cancelled add keeps the fields.
    setOwn((a) => (added ? null : { ...a, phase: { kind: "idle" } }));
  }

  // ---- Remove leftovers (plan.md D7, board M7) ----

  async function startLeftovers(leftovers: LeftoversTarget) {
    if (running || blockedReason !== null) return;
    const response = await review({ action: "submodule-leftovers", addReviewToken: leftovers.token });
    if (response === null) return;
    const reviewed = reviewedOf(response);
    if (reviewed === null || !Array.isArray(reviewed.plan.folders)) return setLines([leftoversRefusal(leftovers, response)]);
    setOverlay({ kind: "leftovers", target: leftovers, plan: reviewed.plan as LeftoversPlan, token: reviewed.token });
  }

  // ---- Remove (plan.md D4, boards M4 and M5) ----

  async function startRemove(row: ManageRow) {
    if (running || blockedReason !== null) return;
    setLines([{ key: `checking:${row.path}`, path: row.path, text: S.checking }]);
    const response = await review({ action: "submodule-remove", path: row.path });
    if (response === null) return;
    const reviewed = reviewedOf(response);
    if (reviewed === null || !isObject(reviewed.plan.row)) return setLines([{ key: `refusal:${row.path}`, path: row.path, text: refusalLine(response, row), refusal: true }]);
    setLines([]);
    setOverlay({ kind: "remove", row, plan: reviewed.plan as RemovePlan, token: reviewed.token });
  }

  // ---- Synchronize (plan.md D5, board M6) ----

  async function startSync(path: string | null, row: ManageRow | null = null) {
    if (running || blockedReason !== null) return;
    setLines([]);
    const response = await review({ action: "submodule-sync", path });
    if (response === null) return;
    const reviewed = reviewedOf(response);
    if (reviewed === null || !Array.isArray(reviewed.plan.rows)) return setLines([{ key: `refusal:${path ?? ""}`, path, text: refusalLine(response, row), refusal: true }]);
    setOverlay({ kind: "sync", path, rows: reviewed.plan.rows as SubmoduleSyncRow[], token: reviewed.token });
  }

  // ---- Initialize (plan.md D6, board M7) ----

  async function startInit(row: ManageRow) {
    if (running || blockedReason !== null) return;
    setLines([]);
    const response = await review({ action: "submodule-init", path: row.path });
    if (response === null) return;
    const reviewed = reviewedOf(response);
    if (reviewed === null || !isObject(reviewed.plan.row) || !isObject(reviewed.plan.values)) return setLines([{ key: `refusal:${row.path}`, path: row.path, text: refusalLine(response, row), refusal: true }]);
    setOverlay({ kind: "init", row, plan: reviewed.plan as InitPlan, token: reviewed.token });
  }

  function confirm(o: Overlay) {
    setOverlay(null);
    if (o.kind === "leftovers") void run(o.token, "submodule-leftovers", () => S.leftoversRunning, (r) => leftoversOutcome(o.target, r, o.plan.wsl));
    else if (o.kind === "init") void run(o.token, "submodule-init", () => S.initializing(o.row.path), (r) => initOutcome(o.row.path, r));
    else if (o.kind === "remove") {
      const path = o.row.path;
      void run(o.token, "submodule-remove", (event) => {
        const i = counter(event, "step");
        const n = counter(event, "stepCount");
        return S.removing(path, i ?? 1, n ?? o.plan.steps.length);
      }, (r) => removeOutcome(path, r));
    } else void run(o.token, "submodule-sync", () => S.syncing, syncOutcome);
  }

  const addPanel =
    add === null || add.repositoryId !== repositoryId ? null : (
      <AddSubmodulePanel phase={add.phase} refusal={add.refusal} blockedReason={blockedReason} running={running && add.phase.kind === "idle"} opener={add.opener} onSubmit={(r) => void submitAdd(r)} onStop={onCancel} onClose={closeAdd} />
    );
  const overlays =
    overlay === null ? null : overlay.kind === "leftovers" ? (
      <LeftoversConfirm plan={overlay.plan} onConfirm={() => confirm(overlay)} onCancel={() => setOverlay(null)} />
    ) : overlay.kind === "remove" ? (
      <RemoveConfirm path={overlay.row.path} plan={overlay.plan} onConfirm={() => confirm(overlay)} onCancel={() => setOverlay(null)} />
    ) : overlay.kind === "init" ? (
      <InitConfirm path={overlay.row.path} plan={overlay.plan} onConfirm={() => confirm(overlay)} onCancel={() => setOverlay(null)} />
    ) : (
      <SyncConfirm path={overlay.path} rows={overlay.rows} onConfirm={() => confirm(overlay)} onCancel={() => setOverlay(null)} />
    );
  return {
    addPanel,
    overlays,
    lines: lines.map((line) => (line.leftovers === undefined ? line : { ...line, action: { label: S.leftoversMenu, reason: running ? RUNNING_REASON : blockedReason, onRun: () => void startLeftovers(line.leftovers!) } })),
    startAdd,
    closeAdd,
    startRemove: (row: ManageRow) => void startRemove(row),
    startInit: (row: ManageRow) => void startInit(row),
    startSync: (path: string | null, row: ManageRow | null = null) => void startSync(path, row),
  };
}
