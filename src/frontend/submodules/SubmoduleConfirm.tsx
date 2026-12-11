// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useRef } from "react";
import type { SubmoduleRemovePlan, SubmoduleSyncRow } from "../../contracts/submodules";
import { AlertConfirm } from "../changes/RevertConfirm";
import { Button } from "../components/ui/button";
import { DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import { S, syncRowText } from "./texts";
import type { z } from "zod";

// Feature 025 spec FR-020 to FR-022, FR-040 to FR-043, plan.md D4, D5, boards M4 and M6. Cancel has the first focus in each modal.

export type RemovePlan = z.infer<typeof SubmoduleRemovePlan>;

export type RemoveConfirmProps = { path: string; plan: RemovePlan; onConfirm(): void; onCancel(): void; finalFocus?: () => HTMLElement | null };

/** Plan.md D4: `removeStoredStays` shows above the change list. Step 1 (the folder) shows only for a checked-out row. */
export function RemoveConfirm({ path, plan, onConfirm, onCancel, finalFocus }: RemoveConfirmProps) {
  const { count, paths } = plan.ignored;
  const more = count - paths.length;
  return (
    <AlertConfirm
      title={S.removeTitle(path)}
      body={plan.row.storedRepository === null ? null : S.removeStoredStays(plan.row.storedRepository)}
      paths={null}
      more={null}
      notices={[]}
      noUndo={false}
      button={S.removeConfirm}
      onConfirm={onConfirm}
      onCancel={onCancel}
      finalFocus={finalFocus}
    >
      <ul data-slot="remove-changes" className="flex list-disc flex-col gap-1 pl-4">
        {plan.steps.includes(1) ? <li className="break-all">{S.removeFolder(path)}</li> : null}
        <li>{S.removeIndex}</li>
        <li>{S.removeSettings}</li>
      </ul>
      {/* The AlertConfirm path list decodes base64. The plan holds text paths, so the list is here. */}
      {count === 0 ? null : (
        <>
          <p data-slot="remove-ignored">{S.removeIgnored(count)}</p>
          <ul className="max-h-[360px] overflow-y-auto rounded-sm border border-divider bg-canvas px-2 py-1.5 font-mono leading-[18px] select-text">
            {paths.map((p) => (
              <li key={p} className="break-all">
                {p}
              </li>
            ))}
          </ul>
          {more <= 0 ? null : <p>{S.moreFiles(more)}</p>}
        </>
      )}
    </AlertConfirm>
  );
}

const SYNC_NOTE: Record<SubmoduleSyncRow["state"], string | null> = { change: null, same: S.syncSame, inactive: S.syncInactive, relative: S.syncRelative };

export type SyncConfirmProps = { path: string | null; rows: readonly SubmoduleSyncRow[]; onConfirm(): void; onCancel(): void; finalFocus?: () => HTMLElement | null };

/** Plan.md D5 and board M6: one `syncRow` per row, then the note of its state. Synchronize is a routine action, so it has the primary style. */
export function SyncConfirm({ path, rows, onConfirm, onCancel, finalFocus }: SyncConfirmProps) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog.Root open onOpenChange={(next) => void (next || onCancel())}>
      <DialogContent showCloseButton={false} initialFocus={cancel} finalFocus={finalFocus ?? true} className="flex flex-col gap-0 p-0 sm:max-w-lg">
        <div className="px-4 pt-4 pb-2">
          <DialogTitle className="text-sm/5 font-semibold [overflow-wrap:anywhere]">{path === null ? S.syncTitle : S.syncRowTitle(path)}</DialogTitle>
        </div>
        <div className="flex min-h-0 flex-col gap-2 px-4 pb-3">
          <DialogDescription className="text-xs/relaxed text-foreground">{S.syncBody}</DialogDescription>
          <ul data-slot="sync-rows" className="flex max-h-[360px] flex-col gap-1 overflow-y-auto rounded-sm border border-divider bg-canvas px-2 py-1.5 select-text">
            {rows.map((row) => (
              <li key={row.path} className="flex flex-col">
                <span className="break-all">{syncRowText(row)}</span>
                {SYNC_NOTE[row.state] === null ? null : <span className="text-muted-text">{SYNC_NOTE[row.state]}</span>}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex justify-end gap-2 border-t border-divider px-3 py-2">
          <Button ref={cancel} variant="outline" onClick={onCancel}>
            {S.cancel}
          </Button>
          <Button onClick={onConfirm}>{S.syncConfirm}</Button>
        </div>
      </DialogContent>
    </AlertDialog.Root>
  );
}
