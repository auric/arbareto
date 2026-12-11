// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useId } from "react";
import { ConfirmPopover } from "../components/confirm-popover";
import { TagPoints } from "./TagDeleteConfirm";
import { TAG_PUSH, type TagTarget } from "./texts";

// Feature 017 spec FR-010, FR-012, FR-013, plan.md D3 and D12 G11 to G13d, board B1 states 7 and 8.

/** The remote choice of a tag action: the configured remotes, the chosen remote, and the state of its review. */
export type RemotePick = {
  tag: TagTarget;
  remotes: readonly string[];
  remote: string | null;
  /** True when the review of `remote` gave a token. */
  ready: boolean;
  /** The refusal text of the review of `remote`. */
  error: string | null;
};

/** The unavailable state of the confirm button: G13 without a choice, the refusal, or no reason while the review runs. Null: available. */
export const pickUnavailable = (pick: RemotePick) => (pick.ready ? null : { reason: pick.remote === null ? TAG_PUSH.select : pick.error });

/** The radio group of the configured remotes (spec FR-012, plan.md D4). */
export function RemoteRadios({ label, pick, onPick }: { label: string; pick: RemotePick; onPick(remote: string): void }) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="sr-only">{label}</legend>
      {pick.remotes.map((remote) => (
        <label key={remote} className="flex items-center gap-2 [overflow-wrap:anywhere]">
          <input type="radio" name={name} checked={pick.remote === remote} onChange={() => onPick(remote)} />
          {remote}
        </label>
      ))}
    </fieldset>
  );
}

/** The Push tag confirmation, anchored to the tag row. Cancel has the first focus. Push runs only after the review of the chosen remote. */
export function TagPushPopover({ name, anchor, pick, onPick, onConfirm, onCancel, finalFocus }: { name: string; anchor: Element | null; pick: RemotePick; onPick(remote: string): void; onConfirm(): void; onCancel(): void; finalFocus(): HTMLElement | boolean }) {
  const title = TAG_PUSH.title(name);
  return (
    <ConfirmPopover open anchor={anchor} title={title} confirmLabel={TAG_PUSH.button} onConfirm={onConfirm} onCancel={onCancel} finalFocus={finalFocus} unavailable={pickUnavailable(pick) ?? undefined}>
      <RemoteRadios label={title} pick={pick} onPick={onPick} />
      <p>
        <TagPoints tag={pick.tag} />
      </p>
      <p>{TAG_PUSH.only}</p>
    </ConfirmPopover>
  );
}
