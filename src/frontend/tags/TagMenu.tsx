// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { Copy01Icon, Delete02Icon, Upload04Icon } from "@hugeicons/core-free-icons";
import { useRef, useState } from "react";
import type { RefEntry } from "../../contracts/envelope";
import { useCopy } from "../app/RepositoryStates";
import { ActionMenu, focusOf, type ActionItem } from "../components/action-menu";
import { RUNNING_REASON } from "../components/running-tooltip";
import { fullRef, SHOW_TAG_HISTORY, shownHistoryItems, type ShownHistory } from "../refs/ReferencesSidebar";

// Feature 017 spec FR-001 and FR-002, plan.md D1, D12 (G1 to G4, G4a, G56), and D13 board B1.

export const TAG_TEXTS = {
  push: "Push tag…",
  delete: "Delete tag…",
  deleteRemote: "Delete tag on remote…",
  copy: "Copy tag name",
  menu: (name: string) => `Actions for tag ${name}`,
  invalidUtf8: "The tag name is not valid UTF-8, so Arbareto cannot use it.",
} as const;

/** G1, G2, and G3. */
export type TagAction = "push" | "delete" | "deleteRemote";

export type TagMenuProps = {
  /** Another Git action runs. G1 to G3 then give G56 in the tooltip and the accessible description (004 plan D15 running rule). */
  running: boolean;
  /** Starts G1, G2, or G3 on the tag entry. The Del key gives `delete`. */
  onAction(entry: RefEntry, action: TagAction, anchor: HTMLElement): void;
  /** Shows the reason of an unavailable Del key in the status bar, as for a branch key. */
  onNotice(text: string): void;
  /** Feature 019 spec FR-051: the selected-branches scope. Without it, the menu has no 019 items. */
  shownHistory?: ShownHistory;
};

/** The tag menu of a References sidebar tag row or a History tag label. `onTag` is the sidebar `onTagAction`; `menu` renders the open menu. */
export function useTagMenu({ running, onAction, onNotice, shownHistory }: TagMenuProps) {
  const [menu, setMenu] = useState<{ entry: RefEntry; anchor: HTMLElement; byKey: boolean } | null>(null);
  // Base UI returns the menu focus after the next dialog or popover took it, so G1 to G3 keep the focus where they put it.
  const handoff = useRef(false);
  const copy = useCopy();
  // G4b: a name that is not valid UTF-8 gives no exact `refs/tags/<name>`, so every item is unavailable.
  const reasonOf = (entry: RefEntry) => (entry.invalidUtf8 ? TAG_TEXTS.invalidUtf8 : running ? RUNNING_REASON : null);

  function onTag(entry: RefEntry, action: "menu" | "delete", anchor: HTMLElement, byKey = false) {
    if (action === "menu") {
      handoff.current = false;
      return setMenu({ entry, anchor, byKey });
    }
    const reason = reasonOf(entry);
    if (reason !== null) return onNotice(reason);
    onAction(entry, "delete", anchor);
  }

  if (menu === null) return { onTag, menu: null };
  const { entry, anchor, byKey } = menu;
  const reason = reasonOf(entry);
  const item = (label: string, action: TagAction, icon: ActionItem["icon"], danger = false): ActionItem => ({
    label,
    icon,
    keys: action === "delete" ? { aria: "Delete", text: "Del" } : undefined,
    reason,
    running: reason === RUNNING_REASON,
    danger,
    onSelect: () => {
      handoff.current = true;
      setMenu(null);
      onAction(entry, action, anchor);
    },
  });
  // Board B1: G1 to G3, a separator, then G4. Spec FR-002: G4 is available for every tag name that is valid UTF-8.
  const groups: ActionItem[][] = [
    [item(TAG_TEXTS.push, "push", Upload04Icon), item(TAG_TEXTS.delete, "delete", Delete02Icon, true), item(TAG_TEXTS.deleteRemote, "deleteRemote", Delete02Icon, true)],
    [{ label: TAG_TEXTS.copy, icon: Copy01Icon, reason: entry.invalidUtf8 ? TAG_TEXTS.invalidUtf8 : null, onSelect: () => (setMenu(null), copy(entry.name)) }],
  ];
  // Feature 019 plan.md D9: the 019 group follows the 017 groups. A name that is not valid UTF-8 has no full ref, so it gets no 019 group.
  const ref = fullRef(entry);
  if (ref !== null && shownHistory !== undefined) groups.push(shownHistoryItems(ref, SHOW_TAG_HISTORY, shownHistory, () => setMenu(null)));
  return {
    onTag,
    menu: <ActionMenu label={TAG_TEXTS.menu(entry.name)} groups={groups} open anchor={anchor} byKey={byKey} finalFocus={() => (handoff.current ? false : focusOf(anchor))} onOpenChange={(next) => void (next || setMenu(null))} />,
  };
}
