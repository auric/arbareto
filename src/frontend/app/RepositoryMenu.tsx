// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useId, type ComponentProps, type Ref } from "react";
import { S } from "../submodules/texts";
import { CREATE_PULL_REQUEST } from "../tools/pull-request";
import { MenubarContent, MenubarGroup, MenubarItem, MenubarMenu, MenubarSeparator, MenubarShortcut, MenubarTrigger } from "../components/ui/menubar";

// plan.md "Compact token system" (Icons, repository menu). The menu holds actions only. Feature 004 plan.md D12 moves the trust actions to the status bar chip.

/** plan.md "Compact token system", Icons: each header menu is at least 220 DIPs wide, so a label and its key stay on one line. */
export const MENU_CONTENT = "min-w-[220px]";

/** The key of a menu item in a right-aligned Muted text column. It never wraps. The item gives the key in `aria-keyshortcuts`, so the column is hidden from assistive technology (feature 004 spec FR-085). */
export function MenuKey({ children }: { children: string }) {
  return <MenubarShortcut aria-hidden="true" className="ml-auto pl-4 text-xs tracking-normal whitespace-nowrap text-muted-text">{children}</MenubarShortcut>;
}

export type RepositoryMenuProps = {
  /** Open folder… (Ctrl+O): runs `chooseRepository`. */
  onOpenRepository(): void;
  /** Recent repositories (Ctrl+R): opens the switcher. The item stays disabled without it. */
  onOpenRecent?(): void;
  onSelectGit(): void;
  /** Feature 003 FR-046: opens the clone panel. The item stays disabled without it. */
  onClone?(): void;
  /** Feature 003 plan.md D12: opens the settings panel. The item stays disabled without it. */
  onOpenSettings?(): void;
  /** Update submodules: opens the submodule review (contract §12). The item stays disabled without it. */
  onUpdateSubmodules?(): void;
  /** The reason of a workbench state that blocks mutations, or null. The item then stays focusable and does nothing (plan.md "Unavailable control"). */
  updateSubmodulesReason?: string | null;
  /** Feature 025 plan.md D1: Add submodule… opens the Add submodule panel. It shares `updateSubmodulesReason`. The item is absent without it. */
  onAddSubmodule?(): void;
  /** Feature 025 plan.md D1: Synchronize submodule URLs… reviews every row. It shares `updateSubmodulesReason`. The item is absent without it. */
  onSyncSubmodules?(): void;
  /** Feature 005 spec FR-034: Edit .gitignore and Edit info/exclude open the ignore editor. The items stay disabled without it. */
  onEditIgnore?(target: "gitignore" | "exclude"): void;
  /** Feature 018 plan.md D5: Open terminal and Open in Explorer open the top level of the repository. The items stay disabled without them. */
  onOpenTerminal?(): void;
  onOpenInExplorer?(): void;
  /** Feature 018 plan.md D6: Create pull request of the current branch. The item stays disabled without it. A reason keeps the item focusable, and it does nothing. */
  pullRequest?: { reason: string | null; open(): void } | null;
  onOpenChange?(open: boolean, details?: { reason?: string }): void;
  triggerRef?: Ref<HTMLButtonElement>;
  finalFocus?: ComponentProps<typeof MenubarContent>["finalFocus"];
};

/** The repository menu of the header menu bar. Render it inside `Menubar`. */
export function RepositoryMenu({ onOpenRepository, onOpenRecent, onSelectGit, onClone, onOpenSettings, onUpdateSubmodules, updateSubmodulesReason = null, onAddSubmodule, onSyncSubmodules, onEditIgnore, onOpenTerminal, onOpenInExplorer, pullRequest = null, onOpenChange, triggerRef, finalFocus }: RepositoryMenuProps) {
  const updateReasonId = useId();
  const pullReasonId = useId();
  const pullReason = pullRequest?.reason ?? null;
  const submoduleItem = (run: (() => void) | undefined, label: string) =>
    run === undefined ? null : (
      <>
        <MenubarItem disabled={updateSubmodulesReason !== null} aria-describedby={updateSubmodulesReason === null ? undefined : updateReasonId} onClick={updateSubmodulesReason === null ? run : undefined}>
          {label}
        </MenubarItem>
        {updateSubmodulesReason === null ? null : (
          <div aria-hidden className="px-2 py-1.5 text-xs whitespace-normal text-muted-text">
            {updateSubmodulesReason}
          </div>
        )}
      </>
    );
  return (
    <MenubarMenu onOpenChange={onOpenChange}>
      <MenubarTrigger ref={triggerRef}>Repository</MenubarTrigger>
      <MenubarContent finalFocus={finalFocus} className={MENU_CONTENT}>
        <MenubarGroup>
          <MenubarItem aria-keyshortcuts="Control+O" onClick={onOpenRepository}>
            Open folder…<MenuKey>Ctrl+O</MenuKey>
          </MenubarItem>
          <MenubarItem aria-keyshortcuts="Control+R" disabled={onOpenRecent === undefined} onClick={onOpenRecent}>
            Recent repositories<MenuKey>Ctrl+R</MenuKey>
          </MenubarItem>
          <MenubarItem disabled={onClone === undefined} onClick={onClone}>
            Clone…
          </MenubarItem>
        </MenubarGroup>
        <MenubarSeparator />
        <MenubarGroup>
          <MenubarItem onClick={onSelectGit}>Select Git</MenubarItem>
          <MenubarItem disabled={onOpenSettings === undefined} onClick={onOpenSettings}>
            Settings…
          </MenubarItem>
        </MenubarGroup>
        <MenubarSeparator />
        <MenubarGroup>
          <MenubarItem
            disabled={onUpdateSubmodules === undefined || updateSubmodulesReason !== null}
            aria-describedby={updateSubmodulesReason === null ? undefined : updateReasonId}
            onClick={updateSubmodulesReason === null ? onUpdateSubmodules : undefined}
          >
            Update submodules
          </MenubarItem>
          {updateSubmodulesReason === null ? null : (
            <div id={updateReasonId} aria-hidden className="px-2 py-1.5 text-xs whitespace-normal text-muted-text">
              {updateSubmodulesReason}
            </div>
          )}
          {submoduleItem(onAddSubmodule, S.addMenu)}
          {submoduleItem(onSyncSubmodules, S.syncMenu)}
        </MenubarGroup>
        <MenubarSeparator />
        <MenubarGroup>
          <MenubarItem disabled={onEditIgnore === undefined} onClick={() => onEditIgnore?.("gitignore")}>
            Edit .gitignore
          </MenubarItem>
          <MenubarItem disabled={onEditIgnore === undefined} onClick={() => onEditIgnore?.("exclude")}>
            Edit info/exclude
          </MenubarItem>
        </MenubarGroup>
        <MenubarSeparator />
        <MenubarGroup>
          <MenubarItem disabled={onOpenTerminal === undefined} onClick={onOpenTerminal}>
            Open terminal
          </MenubarItem>
          <MenubarItem disabled={onOpenInExplorer === undefined} onClick={onOpenInExplorer}>
            Open in Explorer
          </MenubarItem>
        </MenubarGroup>
        <MenubarSeparator />
        <MenubarGroup>
          <MenubarItem disabled={pullRequest === null || pullReason !== null} aria-describedby={pullReason === null ? undefined : pullReasonId} onClick={pullReason === null ? pullRequest?.open : undefined}>
            {CREATE_PULL_REQUEST}
          </MenubarItem>
          {pullReason === null ? null : (
            <div id={pullReasonId} aria-hidden className="max-w-[380px] px-2 py-1.5 text-xs whitespace-normal text-muted-text [overflow-wrap:anywhere]">
              {pullReason}
            </div>
          )}
        </MenubarGroup>
      </MenubarContent>
    </MenubarMenu>
  );
}
