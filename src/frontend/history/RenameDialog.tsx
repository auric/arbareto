// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useId, useRef, useState, type ComponentProps } from "react";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "../components/ui/dialog";
import { FILE_TOOL_TEXT as T } from "./file-tools-text";

// Feature 013 plan.md D8 "Dialog" and D12 "Rename dialog" (board 15). Spec FR-036, FR-038.

export type RenameDialogProps = {
  /** The repository-relative path of the file. */
  from: string;
  /** The send waits for a new listing, and no review runs. Cancel and Esc then close the dialog. */
  waiting?: boolean;
  /** Runs the review. The answer is the refusal text, or null when the review succeeded. */
  onRename(to: string): Promise<string | null>;
  onCancel(): void;
  finalFocus?: ComponentProps<typeof DialogContent>["finalFocus"];
};

export function RenameDialog({ from, waiting = false, onRename, onCancel, finalFocus }: RenameDialogProps) {
  const [to, setTo] = useState(from);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const fieldId = useId();
  const submit = async () => {
    if (to === "" || busy) return;
    setBusy(true);
    setError(null);
    const refusal = await onRename(to);
    setBusy(false);
    setError(refusal);
  };
  return (
    // The review answer starts the run. Cancel, Esc, and an edit wait for the answer, so a cancel never moves a file.
    <Dialog open onOpenChange={(next) => void (next || (busy && !waiting) || onCancel())}>
      <DialogContent showCloseButton={false} initialFocus={field} finalFocus={finalFocus} className="flex flex-col gap-2 sm:max-w-lg">
        <DialogTitle>{T.renameTitle}</DialogTitle>
        <label htmlFor={fieldId}>{T.newPath}</label>
        <input
          ref={field}
          id={fieldId}
          aria-invalid={error !== null}
          aria-describedby={error === null ? undefined : errorId}
          spellCheck={false}
          autoComplete="off"
          className="h-(--h-button) rounded-sm border border-control-border bg-surface px-2"
          value={to}
          readOnly={busy}
          onChange={(event) => {
            setTo(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void submit();
          }}
        />
        <p>{T.renameLine}</p>
        {error === null ? null : (
          <p id={errorId} role="alert" className="[overflow-wrap:anywhere]">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy && !waiting} focusableWhenDisabled onClick={onCancel}>
            {T.cancel}
          </Button>
          <Button disabled={to === "" || busy} focusableWhenDisabled onClick={() => void submit()}>
            {T.rename}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
