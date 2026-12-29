// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

import { ArrowShrink02Icon, Layers01Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { useEffect, useState } from "react";
import type { WorkspaceSnapshot } from "../../contracts/envelope";
import type { BridgeResponse } from "../bridge";
import type { ActionItem } from "../components/action-menu";
import { staleText } from "../integrate/texts";
import { isObject } from "../lib/utils";
import { branchState, type FixupTarget } from "../state/workbench";
import { shortId } from "../status/OperationStatus";
import { FIXUP, REVIEW_PENDING } from "./commit-texts";

// Feature 020 spec FR-013 and FR-015, plan.md D8 "History commit menu", contract Δ7 `readFixupTarget`.

export type FixupOptions = {
  /** One `readFixupTarget` call. Null without an open repository. */
  read(oid: string): Promise<BridgeResponse> | null;
  operationState: WorkspaceSnapshot["operationState"];
  /** The user changed the amend text. A target clears the amend, so the text would be lost. */
  amendEdited: boolean;
  /** The subject of the History row of `oid`, or the empty string. */
  subjectOf(oid: string): string;
  onTarget(target: FixupTarget): void;
};
type Item = (label: string, icon: IconSvgElement, reason: string | null, start: () => void) => ActionItem;
type Check = { menu: object; at: string; subject: string; reason: string | null };

function checkReason(response: BridgeResponse | null): string | null {
  if (response?.state === "succeeded" && isObject(response.result) && typeof response.result.contained === "boolean") return response.result.contained ? null : FIXUP.notContained;
  return (response === null ? null : staleText(response)) ?? FIXUP.failed;
}

/** The two items of the open commit menu. Each open menu and each move of HEAD runs one check. An answer for an earlier menu or HEAD changes nothing. */
export function useFixupItems(options: FixupOptions | undefined, menu: { oid: string } | null, head: WorkspaceSnapshot["head"] | null, blockedReason: string | null, blockedRunning: boolean): (item: Item) => ActionItem[] {
  const [check, setCheck] = useState<Check | null>(null);
  const branch = head === null ? null : branchState(head);
  const at = head === null || head.state === "unborn" ? "" : `${branch} ${head.oid}`;
  const busy = options?.operationState === "merging" || options?.operationState === "rebasing";
  const blocked =
    (blockedRunning ? blockedReason : busy ? FIXUP.busy : blockedReason) ??
    (head === null ? REVIEW_PENDING : branch === null ? FIXUP.unborn : options?.amendEdited ? FIXUP.amendEdited : null);
  const wanted = options !== undefined && blocked === null;
  useEffect(() => {
    if (menu === null || !wanted) return;
    let current = true;
    const subject = options.subjectOf(menu.oid);
    void Promise.resolve(options.read(menu.oid)).then((response) => void (current && setCheck({ menu, at, subject, reason: checkReason(response) })));
    return () => {
      current = false;
    };
    // One check per open menu and HEAD, not per render.
  }, [menu, at, wanted]);

  return (item) => {
    if (options === undefined || menu === null) return [];
    const done = check !== null && check.menu === menu && check.at === at ? check : null;
    const reason = blocked ?? (done === null ? REVIEW_PENDING : done.reason);
    const start = (kind: FixupTarget["kind"]) => () => options.onTarget({ kind, oid: menu.oid, shortId: shortId(menu.oid), subject: done!.subject, branch: branch! });
    return [item(FIXUP.item.fixup, ArrowShrink02Icon, reason, start("fixup")), item(FIXUP.item.squash, Layers01Icon, reason, start("squash"))];
  };
}
