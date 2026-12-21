// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { AlertConfirm } from "../changes/RevertConfirm";
import { DialogDescription } from "../components/ui/dialog";
import { pickUnavailable, RemoteRadios, type RemotePick } from "./TagPushPopover";
import { TAG_REMOTE_DELETE } from "./texts";

// Feature 017 spec FR-020, FR-024, plan.md D4 and D12 G13 to G13d, G21 to G23, board B1 state 10.

/**
 * The alert dialog of a remote tag delete with the remote choice inside. Cancel has the first focus, and no button is the default (FR-024).
 * `oid` is the object ID of the remote review, which the lease uses. Null while no remote review is ready.
 */
export function RemoteTagDeleteConfirm({ name, pick, oid, onPick, onConfirm, onCancel, finalFocus }: { name: string; pick: RemotePick; oid: string | null; onPick(remote: string): void; onConfirm(): void; onCancel(): void; finalFocus(): HTMLElement | boolean | null }) {
  const title = TAG_REMOTE_DELETE.title(name, pick.remote);
  return (
    <AlertConfirm
      title={title}
      body={null}
      paths={null}
      more={null}
      notices={[]}
      button={TAG_REMOTE_DELETE.button}
      noUndo={false}
      unavailable={pickUnavailable(pick)}
      onConfirm={onConfirm}
      onCancel={onCancel}
      finalFocus={finalFocus}
    >
      <RemoteRadios label={title} pick={pick} onPick={onPick} />
      {/* The lease line follows the radios, so a new pick moves no radio. */}
      <DialogDescription aria-live="polite" className="text-xs/relaxed text-foreground [overflow-wrap:anywhere]">
        {oid === null ? null : (
          <>
            {TAG_REMOTE_DELETE.leaseLead}
            <code>{oid}</code>
            {TAG_REMOTE_DELETE.leaseTail}
          </>
        )}
      </DialogDescription>
    </AlertConfirm>
  );
}
