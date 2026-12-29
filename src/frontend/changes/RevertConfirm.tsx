// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Alert02Icon, AlertCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useRef, type ReactNode } from "react";
import { Button } from "../components/ui/button";
import { DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import type { RevertFilesPlan } from "../../contracts/envelope";
import { pathText } from "./file-actions";
import { MORE_FILES, NO_UNDO, revertConfirmTexts, revertFilesTexts, revertUnstagedTexts, type RevertLinesPlan, type RevertUnstagedPlan } from "./revert-text";

// Feature 008 spec FR-008, FR-009, FR-047, plan.md D12 "Modal" (boards Confirm-lines, Confirm-hunk, Confirm-files, Confirm-unstaged, Forced-colors). The layout follows DeleteConfirm.

export type RevertConfirmProps = {
  plan: RevertLinesPlan | RevertFilesPlan | RevertUnstagedPlan;
  /** Data-model §5: the covered files of an all-unstaged plan that Filter files hides. */
  hidden?: number;
  onConfirm(): void;
  onCancel(): void;
  /** The control that opened the review. It gets focus after the dialog closes. */
  finalFocus?: () => HTMLElement | null;
};

function textsOf(plan: RevertConfirmProps["plan"], hidden: number) {
  if ("submodules" in plan) return { ...revertUnstagedTexts(plan, hidden), paths: plan.paths };
  if ("count" in plan) {
    const t = revertFilesTexts(plan);
    return { ...t, notices: t.newFiles === null ? [] : [t.newFiles], paths: plan.paths };
  }
  return { ...revertConfirmTexts(plan), notices: [], more: 0, paths: null };
}

/** The alert dialog of a revert. Cancel has the first focus. The revert button is no default button and has no access key (FR-008). */
export function RevertConfirm({ plan, hidden = 0, onConfirm, onCancel, finalFocus }: RevertConfirmProps) {
  const texts = textsOf(plan, hidden);
  return <AlertConfirm title={texts.title} body={texts.body} paths={texts.paths} more={texts.more > 0 ? MORE_FILES(texts.more) : null} notices={texts.notices} button={texts.button} onConfirm={onConfirm} onCancel={onCancel} finalFocus={finalFocus} />;
}

export type AlertConfirmProps = {
  title: string;
  /** The dialog description. Null: no description here, and `children` can hold one. */
  body: ReactNode;
  /** Feature 011 plan.md D2: content after the body, such as a commit list. */
  children?: ReactNode;
  /** The paths in a scrolled list, or null for no list. */
  paths: readonly string[] | null;
  /** The line after the list, or null. */
  more: string | null;
  /** Warning notices before the no-undo line. */
  notices: readonly string[];
  /** The danger button. */
  button: string;
  cancel?: string;
  /** False omits the 008 no-undo line. */
  noUndo?: boolean;
  onConfirm(): void;
  onCancel(): void;
  finalFocus?: () => HTMLElement | boolean | null;
  /**
   * Feature 017 plan.md D4: the danger button stays focusable but runs nothing. A non-null reason shows above the buttons and describes the button.
   * Null keeps the button available and the reason live region mounted, so a reason that appears later is announced.
   */
  unavailable?: { reason: string | null } | null;
};

/** The 008 alert dialog (FR-008, FR-047): Cancel has the first focus, the danger button is no default button and has no access key. Feature 010 plan.md D13 "Hard dialog" reuses it. */
export function AlertConfirm({ title, body, children, paths, more, notices, button, cancel: cancelLabel = "Cancel", noUndo = true, onConfirm, onCancel, finalFocus, unavailable }: AlertConfirmProps) {
  const cancel = useRef<HTMLButtonElement>(null);
  const reasonId = useId();
  const reason = unavailable?.reason ?? null;
  return (
    <AlertDialog.Root open onOpenChange={(next) => void (next || onCancel())}>
      <DialogContent showCloseButton={false} initialFocus={cancel} finalFocus={finalFocus ?? true} className="flex flex-col gap-0 p-0 sm:max-w-lg">
        <div className="flex items-start gap-2 px-4 pt-4 pb-2">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden="true" className="mt-0.5 size-(--icon-size) shrink-0 text-removed" />
          <DialogTitle className="text-sm leading-[calc(20px+var(--grow))] font-semibold [overflow-wrap:anywhere]">{title}</DialogTitle>
        </div>
        <div className="flex flex-col gap-2 px-4 pb-3">
          {body === null ? null : <DialogDescription className="text-xs/relaxed text-foreground">{body}</DialogDescription>}
          {children}
          {paths === null ? null : (
            <ul className="max-h-[360px] overflow-y-auto rounded-sm border border-divider bg-canvas px-2 py-1.5 font-mono leading-[calc(18px+var(--grow))] select-text">
              {paths.map((path) => (
                <li key={path} className="break-all">
                  {pathText(path)}
                </li>
              ))}
            </ul>
          )}
          {more === null ? null : <p>{more}</p>}
          {notices.map((notice) => (
            <p key={notice} className="flex items-start gap-2 rounded-sm bg-warning-fill p-2">
              <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden="true" className="mt-px size-(--icon-size) shrink-0 text-warning" />
              <span>{notice}</span>
            </p>
          ))}
          {noUndo ? (
            <p className="flex items-start gap-2 rounded-sm bg-removed-fill p-2">
              <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} aria-hidden="true" className="mt-px size-(--icon-size) shrink-0 text-removed" />
              <span>{NO_UNDO}</span>
            </p>
          ) : null}
        </div>
        {unavailable === undefined ? null : (
          <p id={reasonId} role="status" className={reason === null ? "sr-only" : "px-4 pb-2 text-xs text-muted-text"}>
            {reason}
          </p>
        )}
        <div className="flex justify-end gap-2 border-t border-divider px-3 py-2">
          <Button ref={cancel} variant="outline" onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            data-danger="true"
            className="bg-removed text-surface hover:bg-removed/80"
            disabled={unavailable != null}
            focusableWhenDisabled={unavailable !== undefined}
            aria-describedby={reason === null ? undefined : reasonId}
            onClick={unavailable == null ? onConfirm : undefined}
          >
            {button}
          </Button>
        </div>
      </DialogContent>
    </AlertDialog.Root>
  );
}
