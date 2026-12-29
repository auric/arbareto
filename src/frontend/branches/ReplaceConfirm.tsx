// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Alert02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRef } from "react";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../components/ui/dialog";
import { UNCHECKED } from "../sync/conflict-texts";
import { T } from "./texts";

/** The plan fields of the files that Git replaces with no word. */
export type Replaces = { ignoredReplaced?: number; laterUnchecked?: true };
export const asks = (plan: Replaces) => plan.ignoredReplaced !== undefined || plan.laterUnchecked !== undefined;

export type ReplaceConfirmProps = {
  title: string;
  /** The branch whose files Git writes. */
  name: string;
  plan: Replaces;
  button: string;
  onConfirm(): void;
  onCancel(): void;
  finalFocus?: () => HTMLElement | boolean;
};

/** Feature 003 FR-027 and feature 004 FR-015 and FR-022: Pull, Create branch, and Merge ask before Git replaces ignored files. Cancel has the initial focus. */
export function ReplaceConfirm({ title, name, plan, button, onConfirm, onCancel, finalFocus }: ReplaceConfirmProps) {
  const cancel = useRef<HTMLButtonElement>(null);
  const lines = [...(plan.ignoredReplaced === undefined ? [] : [T.ignoredReplaced(plan.ignoredReplaced, name)]), ...(plan.laterUnchecked === undefined ? [] : [UNCHECKED])];
  return (
    <Dialog open onOpenChange={(next) => void (next || onCancel())}>
      <DialogContent showCloseButton={false} initialFocus={cancel} finalFocus={finalFocus ?? true} className="flex flex-col gap-2 sm:max-w-lg">
        <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
        {/* The initial focus is on Cancel, below the texts. The description reads them out. */}
        <DialogDescription render={<div />} className="flex flex-col gap-2 text-xs/relaxed text-foreground">
          {lines.map((line) => (
            <p key={line} className="flex items-start gap-2 [overflow-wrap:anywhere]">
              <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden="true" className="mt-px size-(--icon-size) shrink-0 text-warning" />
              <span>{line}</span>
            </p>
          ))}
        </DialogDescription>
        <div className="flex justify-end gap-2">
          <Button ref={cancel} variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button className="danger-button" onClick={onConfirm}>
            {button}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
