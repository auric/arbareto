// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { FolderSyncIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, type Ref } from "react";
import type { ChangeEntry, WorkspaceSnapshot } from "../../contracts/envelope";
import { WarningIcon } from "../app/NoticeBand";
import type { WorkRead } from "../changes/SubmodulePreview";
import { Button } from "../components/ui/button";

// plan.md "Notice band" and "Required visible states", Submodule notice (contract §12 "Discovery notice").

/**
 * The `submoduleNotice.count` without the moved submodules that `readSubmoduleWork` proves ahead of their recorded commit.
 * The proof holds only for the recorded commit that the answer names. A moved submodule without an answer waits outside the count until its page cycle ends or fails.
 * An earlier answer stays until the new one arrives.
 */
export function submoduleNoticeCount({ snapshotId, submoduleNotice }: Pick<WorkspaceSnapshot, "snapshotId" | "submoduleNotice">, entries: readonly ChangeEntry[], read: WorkRead | null): number {
  const named = new Set(submoduleNotice.paths);
  const hidden = entries.filter((e) => {
    // git-status(1) porcelain v2: `<sub>` `SC..` marks a changed commit, the second object ID is the index one, and `mW` is not 160000 for a deleted submodule folder.
    if (e.category !== "unstaged" || !e.submodule?.startsWith("SC") || e.modes?.[2] !== "160000" || !named.has(e.path)) return false;
    if (read === null) return true;
    if (read.work === null) return false;
    const row = read.rows.get(e.pathBytes);
    if (row?.entry !== undefined && "relation" in row.entry) return row.entry.relation === "ahead" && row.entry.recorded === e.oids?.[1];
    if (row?.entry.state === "not-located") return false;
    return row?.snapshotId !== snapshotId && (read.more || read.snapshotId !== snapshotId);
  });
  return submoduleNotice.count - hidden.length;
}

export type SubmoduleNoticeProps = {
  count: number;
  /** Starts the one-click update (feature 004 plan D13). */
  onUpdate(): void;
  buttonRef?: Ref<HTMLButtonElement>;
  /** The reason of a workbench state that blocks mutations, or null. The button then stays focusable and does nothing (plan.md "Unavailable control"). */
  blockedReason?: string | null;
};

/** The submodule row of the notice band. */
export function SubmoduleNotice({ count, onUpdate, buttonRef, blockedReason = null }: SubmoduleNoticeProps) {
  const reasonId = useId();
  const blocked = blockedReason !== null;
  return (
    <div data-slot="submodule-notice" className="flex flex-wrap items-center gap-x-2 py-1" style={{ minHeight: "var(--h-band-row)" }}>
      <span data-icon="warning" className="inline-flex">
        <WarningIcon />
      </span>
      <span>{`Some submodules are not initialized or not at their recorded commit. Count: ${count}.`}</span>
      <Button ref={buttonRef} type="button" variant="outline" size="sm" disabled={blocked} focusableWhenDisabled aria-describedby={blocked ? reasonId : undefined} onClick={() => void (blocked || onUpdate())}>
        <HugeiconsIcon icon={FolderSyncIcon} strokeWidth={2} aria-hidden="true" />
        Update submodules
      </Button>
      {blocked ? (
        <span id={reasonId} className="text-muted-text">
          {blockedReason}
        </span>
      ) : null}
    </div>
  );
}
