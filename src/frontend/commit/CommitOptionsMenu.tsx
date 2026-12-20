// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { SlidersHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRef, useState, type Ref, type RefObject } from "react";
import { ActionMenu } from "../components/action-menu";
import { Button } from "../components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../components/ui/tooltip";
import { AUTHOR_ITEM, OPTIONS_BUTTON, SIGNOFF_ITEM, TEMPLATE_ITEM } from "./texts";

// Feature 020 plan.md D8 and D9, spec FR-003, research.md R10. Mockup board M3.

const SIGNOFF_STORAGE = "arbareto.signoff.v1";
// Research.md R10: the list holds at most 1,000 entries, and the oldest entry goes first.
const SIGNOFF_ENTRIES = 1_000;
// Contract §6 `Fingerprint`: a `worktreeKey` is 64 lowercase hex digits.
const isWorktreeKey = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const storage = () => (typeof localStorage === "undefined" ? null : localStorage);

/** The `worktreeKey` values with sign-off on. Malformed storage reads as empty, and an entry that fails the key form is dropped. */
export function readSignoff(): string[] {
  try {
    const value: unknown = JSON.parse(storage()?.getItem(SIGNOFF_STORAGE) ?? "[]");
    return Array.isArray(value) ? value.filter(isWorktreeKey) : [];
  } catch {
    return [];
  }
}

/** Writes the list with `key` on or off, newest last. Returns the written list. */
export function writeSignoff(list: readonly string[], key: string, on: boolean): string[] {
  const next = list.filter((k) => k !== key);
  if (on) next.push(key);
  const kept = next.slice(-SIGNOFF_ENTRIES);
  try {
    storage()?.setItem(SIGNOFF_STORAGE, JSON.stringify(kept));
  } catch {
    // A refused write keeps the choice for this window session only.
  }
  return kept;
}

export type CommitOptionsMenuProps = {
  signoff: boolean;
  onSignoff(): void;
  /** True while an author override is set. */
  author: boolean;
  /** Opens the author field. The field takes the focus. */
  onAuthor(): void;
  /** The Start from template reason, or null. */
  templateReason: string | null;
  /** Reads the template. The caller moves the focus when the read ends. */
  onTemplate(): void;
  /** The message editor. The menu returns the focus to it (plan.md D8 "Focus"). */
  field: RefObject<HTMLTextAreaElement | null>;
  buttonRef?: Ref<HTMLButtonElement>;
};

/** The Commit options icon button and its menu. The button has no "options active" mark (plan.md D8 layout answers). */
export function CommitOptionsMenu({ signoff, onSignoff, author, onAuthor, templateReason, onTemplate, field, buttonRef }: CommitOptionsMenuProps) {
  const [open, setOpen] = useState(false);
  // Set author… and Start from template move the focus themselves, so the menu leaves the focus where they put it.
  const handOff = useRef(false);
  const groups = [
    [
      { label: SIGNOFF_ITEM, checked: signoff, onSelect: onSignoff },
      {
        label: AUTHOR_ITEM,
        checked: author,
        onSelect: () => {
          handOff.current = true;
          setOpen(false);
          onAuthor();
        },
      },
    ],
    [
      {
        label: TEMPLATE_ITEM,
        reason: templateReason,
        onSelect: () => {
          handOff.current = true;
          onTemplate();
        },
      },
    ],
  ];
  return (
    <Tooltip>
      <ActionMenu
        label={OPTIONS_BUTTON}
        groups={groups}
        open={open}
        onOpenChange={(next) => {
          if (next) handOff.current = false;
          setOpen(next);
        }}
        finalFocus={() => (handOff.current ? false : field.current)}
        trigger={
          <TooltipTrigger render={<Button ref={buttonRef} variant="ghost" size="icon-sm" aria-label={OPTIONS_BUTTON} style={{ width: "var(--h-row-button)", height: "var(--h-row-button)" }} />}>
            <HugeiconsIcon icon={SlidersHorizontalIcon} strokeWidth={2} aria-hidden="true" className="size-(--icon-size)" />
          </TooltipTrigger>
        }
      />
      <TooltipContent>{OPTIONS_BUTTON}</TooltipContent>
    </Tooltip>
  );
}
