// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useRef, useState, type ReactNode } from "react";
import type { RefEntry } from "../../contracts/envelope";
import type { BridgeResponse, createBridge } from "../bridge";
import { refusalText } from "../branches/texts";
import { staleText } from "../integrate/texts";
import { isObject } from "../lib/utils";
import type { Workbench } from "../state/workbench";
import { trackOperation, type StatusOperation } from "../status/OperationStatus";
import type { useSync } from "../sync/useSync";
import { reviewWithTrust, WORKBENCH_TRUST, type AskTrust } from "../trust/ask";
import { RemoteTagDeleteConfirm } from "./RemoteTagDeleteConfirm";
import { TagDeleteConfirm, type DeleteTagPlan } from "./TagDeleteConfirm";
import { useTagMenu, type TagAction, type TagMenuProps } from "./TagMenu";
import { TagPushPopover, type RemotePick } from "./TagPushPopover";
import { EXPIRED } from "../history/commit-texts";
import { remoteRefusal, TAG_DELETE, tagRefusal, type TagTarget } from "./texts";

// Feature 017 spec FR-003 to FR-006, FR-010 to FR-025, plan.md D2 to D4, D9, and D12. The 011 remote branch delete is the pattern.

type Bridge = ReturnType<typeof createBridge>;
type Target = { repositoryId: string; repositoryGeneration: number };
type Sync = Pick<ReturnType<typeof useSync>, "review" | "startReviewed">;
/** Contract Δ3 `SyncPlan` of a tag action: `syncReviewedOf` checks `tag`. */
type SyncPlan = Parameters<Sync["startReviewed"]>[1] & { tag: TagTarget };
type TagSyncAction = "push-tag" | "delete-remote-tag";

type Overlay =
  | { kind: "delete"; entry: RefEntry; anchor: HTMLElement; plan: DeleteTagPlan; token: string }
  | { kind: TagSyncAction; entry: RefEntry; anchor: HTMLElement; pick: RemotePick; plan: SyncPlan | null; token: string | null };

export type TagActionsOptions = {
  bridge: Pick<Bridge, "reviewWorkbench" | "runWorkbench">;
  target(): Target | null;
  repositoryId: string | null;
  /** Another Git action runs (001 FR-015). An operation in progress blocks no tag action (spec FR-017). */
  running: boolean;
  /** Reports a `delete-tag` run to the status bar. */
  onOperation(op: StatusOperation): void;
  /** Shows a text in the status bar. Null clears it. */
  onNotice(text: ReactNode): void;
  workbench: Workbench;
  askTrust?: AskTrust;
  /** The 003 sync flow. Its start reports the tag push and the remote tag delete to the status bar. */
  sync: Sync;
  shownHistory?: TagMenuProps["shownHistory"];
};

const tagRef = (entry: RefEntry) => `refs/tags/${entry.name}`;
const SYNC_ACTIONS: Record<Exclude<TagAction, "delete">, TagSyncAction> = { push: "push-tag", deleteRemote: "delete-remote-tag" };

/** Contract Δ2: the open review without a remote gives the tag and the remote choice, and no token. */
function choiceOf(response: BridgeResponse): { tag: TagTarget; remotes: string[]; preselected: string | null } | null {
  const r = response.result;
  if (response.state !== "succeeded" || !isObject(r) || !isObject(r.plan) || !isObject(r.plan.tag) || !isObject(r.plan.remoteChoice)) return null;
  const choice = r.plan.remoteChoice;
  if (!Array.isArray(choice.remotes) || (choice.preselected !== null && typeof choice.preselected !== "string")) return null;
  return { tag: r.plan.tag as TagTarget, remotes: choice.remotes as string[], preselected: choice.preselected };
}
/** The review with a remote: a token and the plan that names the destination and the tag. */
function syncReviewedOf(response: BridgeResponse): { token: string; plan: SyncPlan } | null {
  const r = response.result;
  return response.state === "succeeded" && isObject(r) && typeof r.syncReviewToken === "string" && isObject(r.plan) && isObject(r.plan.destination) && isObject(r.plan.tag) ? { token: r.syncReviewToken, plan: r.plan as SyncPlan } : null;
}
function deleteReviewedOf(response: BridgeResponse): { token: string; plan: DeleteTagPlan } | null {
  const r = response.result;
  return response.state === "succeeded" && isObject(r) && typeof r.workbenchToken === "string" && isObject(r.plan) && isObject(r.plan.tag) && typeof r.plan.onlyHere === "number" ? { token: r.workbenchToken, plan: r.plan as DeleteTagPlan } : null;
}
/** Plan.md D2: G9 for a confirmed delete, G10 for `STALE_REVIEW` `tag-changed`, G57 for a token that the service does not hold. Another stale run gives the general text. Other results keep the 001 status line. */
function deleteOutcome(response: BridgeResponse, name: string): string | undefined {
  if (response.state === "succeeded") return TAG_DELETE.deleted(name);
  if (response.code === "UNKNOWN_TARGET") return EXPIRED(TAG_DELETE.button);
  const reason = isObject(response.result) ? response.result.reason : undefined;
  return response.code === "STALE_REVIEW" && reason === "tag-changed" ? TAG_DELETE.changed : (staleText(response) ?? undefined);
}

/** The tag menu of the References sidebar and the Delete tag, Push tag, and Delete tag on remote flows. */
export function useTagActions({ bridge, target, repositoryId, running, onOperation, onNotice, workbench, askTrust, sync, shownHistory }: TagActionsOptions) {
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  // The newest review. An older answer, a closed overlay, or another repository changes nothing.
  const seq = useRef(0);
  const busy = useRef(false);
  const [shownFor, setShownFor] = useState(repositoryId);
  if (shownFor !== repositoryId) {
    setShownFor(repositoryId);
    seq.current++;
    setOverlay(null);
  }
  const close = () => {
    seq.current++;
    setOverlay(null);
  };
  const tags = useTagMenu({ running, onAction: start, onNotice, shownHistory });

  /** Runs `step` once at a time. A second request while one runs does nothing. */
  async function once(step: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    try {
      await step();
    } finally {
      busy.current = false;
    }
  }

  function start(entry: RefEntry, action: TagAction, anchor: HTMLElement) {
    void once(async () => {
      const mine = ++seq.current;
      onNotice(null);
      if (action === "delete") {
        const t = target();
        if (t === null) return;
        // The second review takes the generation of the full read after the approval.
        const response = await reviewWithTrust(() => bridge.reviewWorkbench(target() ?? t, { action: "delete-tag", ref: tagRef(entry) }), WORKBENCH_TRUST["delete-tag"], askTrust);
        if (mine !== seq.current) return;
        const reviewed = deleteReviewedOf(response);
        if (reviewed === null) return onNotice(tagRefusal(response) ?? refusalText(response, entry.name));
        return setOverlay({ kind: "delete", entry, anchor, ...reviewed });
      }
      const kind = SYNC_ACTIONS[action];
      const response = await sync.review({ action: kind, ref: tagRef(entry) });
      if (response === null || mine !== seq.current) return;
      const choice = choiceOf(response);
      if (choice === null) return onNotice(tagRefusal(response) ?? refusalText(response, entry.name));
      // Spec FR-012: a preselected remote is reviewed at once. Without one, no remote is chosen.
      setOverlay({ kind, entry, anchor, pick: { tag: choice.tag, remotes: choice.remotes, remote: null, ready: false, error: null }, plan: null, token: null });
      if (choice.preselected !== null) void pick(kind, entry, choice.preselected);
    });
  }

  /** Reviews the chosen remote. The newest choice wins. */
  async function pick(kind: TagSyncAction, entry: RefEntry, remote: string) {
    const mine = ++seq.current;
    const chosen = (o: Overlay | null): o is Extract<Overlay, { kind: TagSyncAction }> => o !== null && o.kind === kind && o.entry.name === entry.name;
    setOverlay((o) => (chosen(o) ? { ...o, pick: { ...o.pick, remote, ready: false, error: null }, plan: null, token: null } : o));
    const response = await sync.review({ action: kind, ref: tagRef(entry), remote });
    if (response === null || mine !== seq.current) return;
    const reviewed = syncReviewedOf(response);
    const error = reviewed === null ? (remoteRefusal(response, remote) ?? tagRefusal(response) ?? refusalText(response, entry.name)) : null;
    setOverlay((o) => (chosen(o) && o.pick.remote === remote ? { ...o, pick: { ...o.pick, ready: reviewed !== null, error }, plan: reviewed?.plan ?? null, token: reviewed?.token ?? null } : o));
  }

  async function runDelete(o: Extract<Overlay, { kind: "delete" }>) {
    close();
    const t = target();
    if (t === null) return;
    // Plan.md D9: the status bar name is G8a, as the close prompt.
    const texts: [string, string, string] = [TAG_DELETE.button, TAG_DELETE.running, `${TAG_DELETE.button} details`];
    const running = TAG_DELETE.runningLine(o.entry.name);
    const response = await trackOperation(
      "runWorkbench",
      undefined,
      (onProgress) => bridge.runWorkbench({ repositoryId: t.repositoryId }, { workbenchToken: o.token, start: true }, onProgress),
      (op) => {
        const outcome = op.response === null ? undefined : deleteOutcome(op.response, o.entry.name);
        onOperation({ ...op, texts, running, ...(outcome === undefined ? {} : { outcome }) });
      },
    );
    workbench.ended("runWorkbench", response, "delete-tag");
  }

  function startSync(o: Extract<Overlay, { kind: TagSyncAction }>) {
    if (o.plan === null || o.token === null) return;
    close();
    sync.startReviewed(o.kind, o.plan, o.token);
  }

  // A row that left the list takes no focus. The dialog then returns the focus as Base UI does.
  const back = (o: Overlay) => () => (o.anchor.isConnected ? o.anchor : true);
  let overlays: ReactNode = null;
  if (overlay?.kind === "delete") {
    overlays = <TagDeleteConfirm name={overlay.entry.name} plan={overlay.plan} onConfirm={() => void runDelete(overlay)} onCancel={close} finalFocus={back(overlay)} />;
  } else if (overlay !== null) {
    const onPick = (remote: string) => void pick(overlay.kind, overlay.entry, remote);
    overlays =
      overlay.kind === "push-tag" ? (
        <TagPushPopover name={overlay.entry.name} anchor={overlay.anchor} pick={overlay.pick} onPick={onPick} onConfirm={() => startSync(overlay)} onCancel={close} finalFocus={back(overlay)} />
      ) : (
        <RemoteTagDeleteConfirm name={overlay.entry.name} pick={overlay.pick} oid={overlay.plan?.tag.oid ?? null} onPick={onPick} onConfirm={() => startSync(overlay)} onCancel={close} finalFocus={back(overlay)} />
      );
  }
  return {
    onTag: tags.onTag,
    overlays: (
      <>
        {tags.menu}
        {overlays}
      </>
    ),
  };
}
