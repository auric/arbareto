// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { Loading03Icon, Target02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useRef, useState } from "react";
import { WarningIcon } from "../app/NoticeBand";
import { failureText, unknownFormText } from "../app/RepositoryStates";
import { IconButton } from "../components/icon-button";
import { Button } from "../components/ui/button";
import { KEYS } from "../keyboard/shortcuts";
import type { HistoryView, Resolved } from "../state/history-view";
import { NAV } from "./nav-texts";

// Feature 019 plan.md D3 and D12, spec FR-010 to FR-015. A non-modal popover on the History heading button.

/** The refusal text of a `resolveRevision` outcome. Codes without a plan.md text use the feature 004 D15 failure text. */
function refusalText(text: string, outcome: Extract<Resolved, { state: "refused" }>) {
  if (outcome.code === "REVISION_NOT_RESOLVED") return NAV.notResolved(text);
  if (outcome.code === "MALFORMED_GIT_OUTPUT") return NAV.malformed;
  if (outcome.code === "INVALID_REVISION_TEXT") {
    if (outcome.reason === "line-break") return NAV.lineBreak;
    if (outcome.reason === "nul") return NAV.nul;
    if (outcome.reason === "length") return NAV.long;
  }
  return outcome.code === null ? unknownFormText(NAV.goTo) : failureText(NAV.goTo, { state: "rejected", code: outcome.code });
}

type Phase = { state: "idle" } | { state: "resolving" } | { state: "refused"; message: ReturnType<typeof refusalText> };

/** The Go to commit heading button and its popover. Enter resolves the unchanged text (FR-012). */
export function GoToCommit({ view, disabled = false }: { view: HistoryView; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>({ state: "idle" });
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const ids = { title: useId(), refusal: useId() };

  async function run() {
    if (phase.state === "resolving") return;
    if (text === "") return setPhase({ state: "refused", message: NAV.empty });
    setPhase({ state: "resolving" });
    const outcome = await view.resolve(text);
    if (outcome.state === "canceled") return setPhase({ state: "idle" });
    if (outcome.state === "refused") return setPhase({ state: "refused", message: refusalText(text, outcome) });
    // FR-015 and plan.md D12: the popover closes when Git finds the commit. The 002 load row shows a long load.
    setPhase({ state: "idle" });
    setOpen(false);
    await view.goToOid(outcome.oid);
  }

  function change(next: boolean) {
    if (!next) view.cancelResolve();
    setOpen(next);
  }

  const refused = phase.state === "refused";
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={change}>
      <IconButton
        ref={button}
        data-go-to-commit=""
        icon={Target02Icon}
        label={NAV.goTo}
        keys={{ aria: KEYS.goToCommit.aria, text: KEYS.goToCommit.text }}
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => change(true)}
      />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner anchor={button} side="bottom" align="start" sideOffset={4} className="isolate z-50">
          <PopoverPrimitive.Popup
            data-slot="go-to-commit"
            aria-labelledby={ids.title}
            initialFocus={field}
            finalFocus={button}
            className="flex w-[min(320px,calc(100vw-32px))] flex-col gap-2 rounded-lg bg-popover p-3 text-xs text-popover-foreground ring-1 ring-control-border outline-hidden"
          >
            <PopoverPrimitive.Title id={ids.title} className="font-semibold">
              {NAV.goTo}
            </PopoverPrimitive.Title>
            <label className="flex flex-col gap-1">
              {NAV.goToField}
              <input
                ref={field}
                type="text"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={refused || undefined}
                aria-describedby={refused ? ids.refusal : undefined}
                className="h-(--h-button) rounded-sm border border-control-border bg-surface px-2 font-mono"
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  if (refused) setPhase({ state: "idle" });
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.key !== "Enter") return;
                  event.preventDefault();
                  void run();
                }}
              />
            </label>
            {phase.state === "resolving" ? (
              <p role="status" className="flex items-center gap-2">
                <HugeiconsIcon icon={Loading03Icon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size) motion-safe:animate-spin" />
                <span className="flex-1">{NAV.resolving}</span>
                <Button variant="outline" size="sm" onClick={() => view.cancelResolve()}>
                  Cancel
                </Button>
              </p>
            ) : null}
            {refused ? (
              <p role="alert" className="flex items-start gap-2">
                <WarningIcon />
                <span id={ids.refusal}>{phase.message}</span>
              </p>
            ) : null}
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
