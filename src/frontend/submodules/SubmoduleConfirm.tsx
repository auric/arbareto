// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useRef, type ReactNode } from "react";
import type { SubmoduleInitPlan, SubmoduleLeftoversPlan, SubmoduleRemovePlan, SubmoduleSyncRow } from "../../contracts/submodules";
import { AlertConfirm } from "../changes/RevertConfirm";
import { Button } from "../components/ui/button";
import { DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import { S, syncRowText } from "./texts";
import type { z } from "zod";

// Feature 025 spec FR-019 to FR-022, FR-040 to FR-043, FR-050, plan.md D4 to D7, boards M4, M6, and M7. Cancel has the first focus in each modal.

export type RemovePlan = z.infer<typeof SubmoduleRemovePlan>;
export type InitPlan = z.infer<typeof SubmoduleInitPlan>;
export type LeftoversPlan = z.infer<typeof SubmoduleLeftoversPlan>;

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
        {plan.section ? <li>{S.removeSettings}</li> : null}
      </ul>
      {/* The AlertConfirm path list decodes base64. The plan holds text paths, so the list is here. */}
      {count === 0 ? null : (
        <>
          <p data-slot="remove-ignored">{S.removeIgnored(count)}</p>
          <ul className="max-h-[360px] overflow-y-auto rounded-sm border border-divider bg-canvas px-2 py-1.5 font-mono leading-[calc(18px+var(--grow))] select-text">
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

export type LeftoversConfirmProps = { plan: LeftoversPlan; onConfirm(): void; onCancel(): void; finalFocus?: () => HTMLElement | null };

/** Plan.md D7 and board M7: each folder with its file count. A WSL distro has no Recycle Bin (005 FR-029). */
export function LeftoversConfirm({ plan, ...rest }: LeftoversConfirmProps) {
  return (
    <AlertConfirm title={S.leftoversTitle} body={plan.wsl ? S.leftoversBodyWsl : S.leftoversBody} paths={null} more={null} notices={plan.wsl ? [S.wslNoBin] : []} noUndo={false} button={S.leftoversConfirm} {...rest}>
      <ul data-slot="leftovers-folders" className={LIST}>
        {plan.folders.map((f) => (
          <li key={f.kind} className="break-all">
            {S.leftoversCount(f.path, f.fileCount)}
          </li>
        ))}
      </ul>
    </AlertConfirm>
  );
}

const SYNC_NOTE: Record<SubmoduleSyncRow["state"], string | null> = { change: null, same: S.syncSame, inactive: S.syncInactive, relative: S.syncRelative };

export type SyncConfirmProps = { path: string | null; rows: readonly SubmoduleSyncRow[]; onConfirm(): void; onCancel(): void; finalFocus?: () => HTMLElement | null };

type RoutineProps = { title: string; body: string; button: string; children: ReactNode; onConfirm(): void; onCancel(): void; finalFocus?: () => HTMLElement | null };

/** A routine confirmation: the confirm button has the primary style. */
function RoutineConfirm({ title, body, button, children, onConfirm, onCancel, finalFocus }: RoutineProps) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog.Root open onOpenChange={(next) => void (next || onCancel())}>
      <DialogContent showCloseButton={false} initialFocus={cancel} finalFocus={finalFocus ?? true} className="flex flex-col gap-0 p-0 sm:max-w-lg">
        <div className="px-4 pt-4 pb-2">
          <DialogTitle className="text-sm leading-[calc(20px+var(--grow))] font-semibold [overflow-wrap:anywhere]">{title}</DialogTitle>
        </div>
        <div className="flex min-h-0 flex-col gap-2 px-4 pb-3">
          <DialogDescription className="text-xs/relaxed text-foreground">{body}</DialogDescription>
          {children}
        </div>
        <div className="flex justify-end gap-2 border-t border-divider px-3 py-2">
          <Button ref={cancel} variant="outline" onClick={onCancel}>
            {S.cancel}
          </Button>
          <Button onClick={onConfirm}>{button}</Button>
        </div>
      </DialogContent>
    </AlertDialog.Root>
  );
}

const LIST = "flex max-h-[360px] flex-col gap-1 overflow-y-auto rounded-sm border border-divider bg-canvas px-2 py-1.5 select-text";

/** Plan.md D5 and board M6: one `syncRow` per row, then the note of its state. */
export function SyncConfirm({ path, rows, ...rest }: SyncConfirmProps) {
  return (
    <RoutineConfirm title={path === null ? S.syncTitle : S.syncRowTitle(path)} body={S.syncBody} button={S.syncConfirm} {...rest}>
      <ul data-slot="sync-rows" className={LIST}>
        {rows.map((row) => (
          <li key={row.path} className="flex flex-col">
            <span className="break-all">{syncRowText(row)}</span>
            {SYNC_NOTE[row.state] === null ? null : <span className="text-muted-text">{SYNC_NOTE[row.state]}</span>}
          </li>
        ))}
      </ul>
    </RoutineConfirm>
  );
}

export type InitConfirmProps = { path: string; plan: InitPlan; onConfirm(): void; onCancel(): void; finalFocus?: () => HTMLElement | null };

/** Plan.md D6 and board M7: the values that Git writes. The update line shows only when `.gitmodules` sets a mode (spec FR-050). */
export function InitConfirm({ path, plan, ...rest }: InitConfirmProps) {
  return (
    <RoutineConfirm title={S.initTitle(path)} body={S.initBody} button={S.initConfirm} {...rest}>
      <ul data-slot="init-values" className={`${LIST} font-mono`}>
        {S.initValues(plan.row.name, plan.values.url, plan.values.update).map((value) => (
          <li key={value} className="break-all">
            {value}
          </li>
        ))}
      </ul>
    </RoutineConfirm>
  );
}
