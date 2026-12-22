// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useId, useRef } from "react";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "../components/ui/dialog";
import { TEXTS } from "./texts";

/** The question before a changed list of the rebase editor goes (feature 023 spec FR-017, FR-018). Cancel has the initial focus. */
export function DiscardDialog({ body, onCancel, onDiscard, finalFocus }: { body: string; onCancel(): void; onDiscard(): void; finalFocus(): HTMLElement | boolean }) {
  const cancel = useRef<HTMLButtonElement>(null);
  const bodyId = useId();
  return (
    <Dialog open onOpenChange={(next) => void (next || onCancel())}>
      <DialogContent role="alertdialog" aria-describedby={bodyId} showCloseButton={false} initialFocus={cancel} finalFocus={finalFocus} className="flex flex-col gap-2 sm:max-w-lg">
        <DialogTitle>{TEXTS.discardTitle}</DialogTitle>
        <p id={bodyId}>{body}</p>
        <div className="flex justify-end gap-2">
          <Button ref={cancel} variant="outline" className="h-(--h-button)" onClick={onCancel}>
            {TEXTS.cancel}
          </Button>
          <Button className="danger-button h-(--h-button)" onClick={onDiscard}>
            {TEXTS.discard}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
