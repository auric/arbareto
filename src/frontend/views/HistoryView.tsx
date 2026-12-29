// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { useEffect, useRef, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { BlameView } from "../blame/BlameView";
import { SearchView, type SearchViewProps } from "../history/SearchView";
import { isEditable, scopedAction, type KeyScope } from "../keyboard/shortcuts";
import type { FileSearch, SearchScope } from "../state/file-search";
import type { Inspection } from "../state/history-view";

// Feature 004 plan.md D15 "Views": History shows the references sidebar, the history list, and the dock.

/** Feature 019 spec FR-023: the region of a Back or Forward key. The Blame list keeps its own Alt+Left (feature 005 plan.md D15 "Blame keys"). */
function navScope(target: Element): KeyScope | null {
  if (target.closest('[data-slot="blame-view"]') !== null) return null;
  if (target.closest('[data-slot="changed-files"]') !== null) return "commitFileList";
  if (target.closest("[data-history-list], [data-history-nav]") !== null) return "historyRow";
  return target.closest('[data-section="commitDetails"]') !== null ? "commitDetails" : null;
}

const noStore = () => () => {};

/** The History view. It stays mounted while another view shows, so the list keeps its scroll and selection. Feature 019 plan.md D11: it takes Ctrl+Shift+G, Back, and Forward. */
export function HistoryView({ active, onNavigate, children }: { active: boolean; onNavigate?: (direction: "back" | "forward") => void; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    // Base UI cancels each key except Tab on an unavailable button that keeps focus. That button handles no key itself.
    if (event.defaultPrevented && target.closest('button[aria-disabled="true"]') === null) return;
    if (scopedAction(event.nativeEvent, "historyView") === "goToCommit") {
      if (isEditable(target)) return;
      // The heading button opens the Go to popover. A hidden list (the blame view) has no Go to.
      const button = frame.current?.querySelector<HTMLElement>("[data-go-to-commit]");
      if (button == null || button.closest("[hidden]") !== null) return;
      event.preventDefault();
      return button.click();
    }
    const scope = navScope(target);
    const action = scope === null ? null : scopedAction(event.nativeEvent, scope);
    if (action !== "back" && action !== "forward") return;
    // WebView2 maps Alt+Left and Alt+Right to page navigation. The keys act also at the list ends.
    event.preventDefault();
    onNavigate?.(action);
  }
  // React runs this handler twice for one event inside a Base UI portal, because the portal has two containers.
  const handled = useRef<Event | null>(null);
  function onMouseDown(event: ReactMouseEvent<HTMLDivElement>) {
    // UI Events `button`: 3 is the back button, 4 is the forward button.
    if (event.button !== 3 && event.button !== 4) return;
    event.preventDefault();
    if (handled.current === event.nativeEvent) return;
    handled.current = event.nativeEvent;
    onNavigate?.(event.button === 3 ? "back" : "forward");
  }
  function onMouseUp(event: ReactMouseEvent<HTMLDivElement>) {
    // Chromium starts the page navigation of buttons 3 and 4 on mouseup, also after a canceled mousedown.
    if (event.button === 3 || event.button === 4) event.preventDefault();
  }
  return (
    <div ref={frame} data-view="history" hidden={!active} className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown} onMouseDown={onMouseDown} onMouseUp={onMouseUp}>
      {children}
    </div>
  );
}

export type HistoryListSlotProps = {
  inspection: Inspection;
  /** Enter or a click on a blame line selects that commit in History (feature 005 spec FR-056). */
  onSelectCommit(oid: string): unknown;
  /** Runs after Back or Escape closed the blame view. */
  onBack?(): void;
  now?: () => number;
  /** Feature 026 plan.md D8: the search view, and the scope of the selected History row. */
  fileSearch?: FileSearch;
  current?: SearchScope | null;
  /** Feature 026 plan.md D5: the match targets of the search view. */
  targets?: Pick<SearchViewProps, "onOpen" | "diffReason" | "onStatus" | "history">;
  /** The History list. */
  children: ReactNode;
};

/** Feature 005 plan.md D15 "Blame view": the blame view takes the place of the History list. The list stays mounted and keeps its scroll and selection. */
export function HistoryListSlot({ inspection, onSelectCommit, onBack, now, fileSearch, current = null, targets, children }: HistoryListSlotProps) {
  const blameOpen = useSyncExternalStore(inspection.subscribe, () => inspection.getState().blame !== null, () => inspection.getState().blame !== null);
  const searchOpen = useSyncExternalStore(fileSearch?.subscribe ?? noStore, () => fileSearch?.getState().open === true, () => fileSearch?.getState().open === true);
  const open = blameOpen || searchOpen;
  const list = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(open);
  // Spec FR-054: Back and Escape return to the History list. Its listbox holds the selected row as the active option.
  useEffect(() => {
    if (wasOpen.current && !open) list.current?.querySelector<HTMLElement>('[role="listbox"]')?.focus();
    wasOpen.current = open;
  }, [open]);
  // Feature 026 spec FR-022: Back from a blame view over the search view returns to the selected match row.
  const results = useRef<HTMLDivElement>(null);
  const wasBlame = useRef(blameOpen);
  useEffect(() => {
    if (wasBlame.current && !blameOpen && searchOpen) results.current?.querySelector<HTMLElement>('[data-slot="file-search-results"] [role="treeitem"][tabindex="0"]')?.focus();
    wasBlame.current = blameOpen;
  }, [blameOpen, searchOpen]);
  return (
    <>
      <div ref={list} hidden={open} className="flex min-h-0 flex-1 flex-col">
        {children}
      </div>
      {/* Feature 026 plan.md D5: the search view stays mounted under the blame view, so it keeps its result and selection. */}
      {searchOpen && fileSearch !== undefined ? (
        <div ref={results} hidden={blameOpen} className="flex min-h-0 flex-1 flex-col">
          <SearchView
            {...targets}
            search={fileSearch}
            current={current}
            onBack={() => {
              fileSearch.close();
              onBack?.();
            }}
          />
        </div>
      ) : null}
      {blameOpen ? (
        <BlameView
          inspection={inspection}
          now={now}
          history={targets?.history}
          onSelectCommit={(oid) => void onSelectCommit(oid)}
          onBack={() => {
            inspection.closeBlame();
            onBack?.();
          }}
        />
      ) : null}
    </>
  );
}
